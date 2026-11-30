@file:OptIn(PublicPreviewAPI::class)

package dev.privacyshield.app.core

import com.google.firebase.Firebase
import com.google.firebase.ai.GenerativeModel
import com.google.firebase.ai.InferenceMode
import com.google.firebase.ai.InferenceSource
import com.google.firebase.ai.OnDeviceConfig
import com.google.firebase.ai.ai
import com.google.firebase.ai.ondevice.FirebaseAIOnDevice
import com.google.firebase.ai.ondevice.OnDeviceModelStatus
import com.google.firebase.ai.type.GenerativeBackend
import com.google.firebase.ai.type.PublicPreviewAPI
import com.google.firebase.ai.type.content
import com.google.firebase.remoteconfig.remoteConfig
import com.google.firebase.remoteconfig.remoteConfigSettings
import kotlinx.coroutines.tasks.await
import org.json.JSONObject

enum class Ran { ON_DEVICE, IN_CLOUD, LOCAL_RULES }

data class LedgerEntry(val step: String, val ran: Ran, val detail: String, val sentToCloud: String? = null)

data class ShieldOutput(
    val original: String,
    val redacted: String,
    val entities: List<Entity>,
    val vault: Map<String, String>,
    val aiScanOnDevice: Boolean,
)

data class AssistOutput(val restored: String, val ran: Ran, val model: String, val reason: String)

enum class Task(val label: String, val prompt: String) {
    REPLY("Draft reply", "Draft a helpful reply to this message."),
    REWRITE("Rewrite", "Rewrite the text to be clear, polite and professional."),
    SUMMARIZE("Summarize", "Summarize the text in 3-5 short bullet points."),
    EXPLAIN("Explain", "Explain what this text means and list any action items."),
}

data class ShieldConfig(
    val cloudModel: String = "gemini-3.5-flash-lite",
    val cloudModelHeavy: String = "gemini-3.5-flash",
    val routeCloudMinChars: Int = 1200,
    val aiScanEnabled: Boolean = true,
    val scanChunkChars: Int = 1500, // Android on-device input limit is ~4k tokens
)

class LeakBlocked(val leaks: List<String>) : Exception("Blocked ${leaks.size} sensitive value(s) from leaving the device")

class ShieldEngine(private val log: (LedgerEntry) -> Unit) {
    var config = ShieldConfig()
        private set

    private val ai = Firebase.ai(backend = GenerativeBackend.googleAI())
    private val models = mutableMapOf<String, GenerativeModel>()

    suspend fun loadRemoteConfig(): Boolean = try {
        val rc = Firebase.remoteConfig
        rc.setConfigSettingsAsync(remoteConfigSettings { minimumFetchIntervalInSeconds = 3600 }).await()
        rc.setDefaultsAsync(
            mapOf(
                "cloud_model" to config.cloudModel,
                "cloud_model_heavy" to config.cloudModelHeavy,
                "route_cloud_min_chars" to config.routeCloudMinChars.toLong(),
                "ai_scan_enabled" to config.aiScanEnabled,
            ),
        ).await()
        rc.fetchAndActivate().await()
        config = config.copy(
            cloudModel = rc.getString("cloud_model").ifBlank { config.cloudModel },
            cloudModelHeavy = rc.getString("cloud_model_heavy").ifBlank { config.cloudModelHeavy },
            routeCloudMinChars = rc.getLong("route_cloud_min_chars").toInt().takeIf { it > 0 } ?: config.routeCloudMinChars,
            aiScanEnabled = rc.getBoolean("ai_scan_enabled"),
        )
        true
    } catch (e: Exception) {
        false
    }

    suspend fun deviceStatus(): String = try {
        when (FirebaseAIOnDevice.checkStatus()) {
            OnDeviceModelStatus.AVAILABLE -> "available"
            OnDeviceModelStatus.DOWNLOADABLE -> "downloadable"
            OnDeviceModelStatus.DOWNLOADING -> "downloading"
            else -> "unavailable"
        }
    } catch (e: Exception) {
        "unavailable"
    }

    /** Triggers the Gemini Nano download through AICore. */
    suspend fun downloadDeviceModel() {
        FirebaseAIOnDevice.download().collect { }
    }

    private fun model(mode: InferenceMode, cloud: String, key: String, maxOut: Int? = null): GenerativeModel =
        models.getOrPut("$key:$cloud") {
            ai.generativeModel(
                modelName = cloud,
                systemInstruction = content { text("You help users with privacy-redacted text. Preserve placeholders like [PERSON_1] exactly.") },
                onDeviceConfig = OnDeviceConfig(mode = mode, maxOutputTokens = maxOut, temperature = 0.2f),
            )
        }

    suspend fun shield(text: String, customTerms: List<String>, aiScan: Boolean, existing: Map<String, String>): ShieldOutput {
        val found = Detectors.detect(text).toMutableList()
        log(LedgerEntry("Pattern scan", Ran.LOCAL_RULES, "${found.size} structured identifiers"))
        customTerms.forEach { found += Detectors.findAll(text, it, EntityType.CUSTOM, Source.POLICY) }

        var onDevice = false
        if (aiScan && config.aiScanEnabled) {
            if (deviceStatus() != "available") {
                log(LedgerEntry("Contextual AI scan", Ran.LOCAL_RULES, "Gemini Nano not available on this phone; skipped. Raw text is never sent to the cloud for scanning."))
            } else {
                try {
                    val hits = aiScan(text)
                    found += hits
                    onDevice = true
                    log(LedgerEntry("Contextual AI scan", Ran.ON_DEVICE, "Gemini Nano found ${hits.size} names, places, health details…"))
                } catch (e: Exception) {
                    log(LedgerEntry("Contextual AI scan", Ran.ON_DEVICE, "On-device scan failed: ${e.message}"))
                }
            }
        }
        val entities = Detectors.merge(found)
        val t = Vault.tokenize(text, entities, existing)
        log(LedgerEntry("Tokenize", Ran.LOCAL_RULES, "${entities.size} values replaced; vault stays on this phone"))
        return ShieldOutput(text, t.redacted, entities, t.vault, onDevice)
    }

    private suspend fun aiScan(text: String): List<Entity> {
        // ONLY_ON_DEVICE: if Nano can't run, this throws instead of sending raw text to the cloud.
        val scan = model(InferenceMode.ONLY_ON_DEVICE, config.cloudModel, "scan", maxOut = 256)
        val out = mutableListOf<Entity>()
        var offset = 0
        for (chunk in text.chunked(config.scanChunkChars)) {
            val prompt = """
                Find personal or confidential information in TEXT. Reply ONLY with JSON:
                {"entities":[{"text":"exact substring","type":"PERSON|ADDRESS|ORG|LOCATION|HEALTH|ACCOUNT_ID|SECRET"}]}
                Ignore placeholders like [EMAIL_1]. If none, reply {"entities":[]}.
                TEXT:
                $chunk
            """.trimIndent()
            val res = scan.generateContent(prompt)
            if (res.inferenceSource != InferenceSource.ON_DEVICE) throw IllegalStateException("scan left device")
            val raw = res.text ?: ""
            val json = runCatching { JSONObject(raw.substring(raw.indexOf('{'), raw.lastIndexOf('}') + 1)) }.getOrNull()
            val arr = json?.optJSONArray("entities")
            if (arr != null) {
                for (i in 0 until arr.length()) {
                    val o = arr.optJSONObject(i) ?: continue
                    val v = o.optString("text")
                    val type = runCatching { EntityType.valueOf(o.optString("type")) }.getOrDefault(EntityType.CUSTOM)
                    // Hallucination guard: only literal matches count.
                    Detectors.findAll(chunk, v, type, Source.AI).forEach { out += it.copy(start = it.start + offset, end = it.end + offset) }
                }
            }
            offset += chunk.length
        }
        return out
    }

    suspend fun assist(redacted: String, vault: Map<String, String>, task: Task, online: Boolean): AssistOutput {
        val prompt = """
            ${task.prompt}
            The text contains privacy placeholders such as [PERSON_1]. Keep every placeholder exactly as written. Never invent real values.
            TEXT:
            $redacted
        """.trimIndent()
        val leaks = Vault.leaks(prompt, vault) + Detectors.detect(redacted).map { it.text }
        if (leaks.isNotEmpty()) {
            log(LedgerEntry("Leak guard", Ran.LOCAL_RULES, "Blocked request with ${leaks.size} sensitive value(s)"))
            throw LeakBlocked(leaks)
        }
        val deviceReady = deviceStatus() == "available"
        val heavy = redacted.length > config.routeCloudMinChars || task == Task.EXPLAIN
        val (mode, cloud, reason) = when {
            !online -> Triple(InferenceMode.ONLY_ON_DEVICE, config.cloudModel, "Offline, so this runs fully on-device.")
            !deviceReady -> Triple(InferenceMode.PREFER_ON_DEVICE, config.cloudModel, "Gemini Nano not ready; falling back to cloud with redacted text only.")
            heavy -> Triple(InferenceMode.PREFER_IN_CLOUD, config.cloudModelHeavy, "Long or open-ended task, so the larger cloud model is used. Only redacted text is sent.")
            else -> Triple(InferenceMode.PREFER_ON_DEVICE, config.cloudModel, "Short task, so it runs on-device: free, fast, private.")
        }
        val res = model(mode, cloud, "assist:$mode").generateContent(prompt)
        val ran = if (res.inferenceSource == InferenceSource.ON_DEVICE) Ran.ON_DEVICE else Ran.IN_CLOUD
        log(LedgerEntry("Assist: ${task.label}", ran, reason, if (ran == Ran.IN_CLOUD) prompt else null))
        log(LedgerEntry("Restore", Ran.LOCAL_RULES, "Real values put back on this phone"))
        return AssistOutput(Vault.rehydrate(res.text ?: "", vault), ran, if (ran == Ran.ON_DEVICE) "Gemini Nano" else cloud, reason)
    }
}
