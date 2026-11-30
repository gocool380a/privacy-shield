package dev.privacyshield.app

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.os.Bundle
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.ClickableText
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.privacyshield.app.core.*
import kotlinx.coroutines.launch

private val Green = Color(0xFF1F5C4A)
private val GreenBg = Color(0xFFE2F1EA)
private val Blue = Color(0xFF2E4FA3)
private val BlueBg = Color(0xFFE5EBFA)
private val Sand = Color(0xFF6B5A2E)
private val SandBg = Color(0xFFF2ECDC)
private val Paper = Color(0xFFF5F3EE)

class MainActivity : ComponentActivity() {
    private var incoming by mutableStateOf<String?>(null)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        incoming = textFrom(intent)
        setContent {
            MaterialTheme(colorScheme = lightColorScheme(primary = Green, background = Paper, surface = Color.White)) {
                ShieldScreen(incoming) { incoming = null }
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        incoming = textFrom(intent)
    }

    private fun textFrom(i: Intent?): String? = when (i?.action) {
        Intent.ACTION_SEND -> i.getStringExtra(Intent.EXTRA_TEXT)
        Intent.ACTION_PROCESS_TEXT -> i.getCharSequenceExtra(Intent.EXTRA_PROCESS_TEXT)?.toString()
        else -> null
    }
}

private fun isOnline(ctx: Context): Boolean {
    val cm = ctx.getSystemService(ConnectivityManager::class.java)
    return cm.getNetworkCapabilities(cm.activeNetwork)?.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) == true
}

private fun copy(ctx: Context, text: String) {
    ctx.getSystemService(ClipboardManager::class.java).setPrimaryClip(ClipData.newPlainText("Privacy Shield", text))
    Toast.makeText(ctx, "Copied", Toast.LENGTH_SHORT).show()
}

private fun share(ctx: Context, text: String) {
    ctx.startActivity(Intent.createChooser(Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, text), "Share safe text"))
}

private fun typeColor(t: EntityType) = when (t) {
    EntityType.PERSON -> Color(0xFFE0603F)
    EntityType.EMAIL, EntityType.PHONE, EntityType.ADDRESS -> Color(0xFFC98A00)
    EntityType.ORG, EntityType.LOCATION -> Color(0xFF3C6FD1)
    EntityType.SECRET, EntityType.IP -> Color(0xFFC2185B)
    EntityType.HEALTH -> Color(0xFF1F8A5F)
    EntityType.CUSTOM -> Color(0xFF666666)
    else -> Color(0xFF7B4FD1)
}

@Composable
private fun ShieldScreen(incoming: String?, consumed: () -> Unit) {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    val ledger = remember { mutableStateListOf<LedgerEntry>() }
    val engine = remember { ShieldEngine { ledger.add(0, it) } }

    var input by remember { mutableStateOf("") }
    var terms by remember { mutableStateOf("") }
    var aiScan by remember { mutableStateOf(true) }
    var device by remember { mutableStateOf("checking") }
    var result by remember { mutableStateOf<ShieldOutput?>(null) }
    var excluded by remember { mutableStateOf(setOf<Int>()) }
    var vault by remember { mutableStateOf(mapOf<String, String>()) }
    var redacted by remember { mutableStateOf("") }
    var task by remember { mutableStateOf(Task.REPLY) }
    var answer by remember { mutableStateOf<AssistOutput?>(null) }
    var busy by remember { mutableStateOf(false) }
    var restoreIn by remember { mutableStateOf("") }

    LaunchedEffect(Unit) {
        engine.loadRemoteConfig()
        device = engine.deviceStatus()
    }

    suspend fun runShield() {
        busy = true
        try {
            val r = engine.shield(input, terms.split(',').map { it.trim() }.filter { it.isNotEmpty() }, aiScan, vault)
            result = r; excluded = emptySet(); vault = r.vault; redacted = r.redacted; answer = null
        } catch (e: Exception) {
            Toast.makeText(ctx, e.message, Toast.LENGTH_LONG).show()
        } finally {
            busy = false
            device = engine.deviceStatus()
        }
    }

    LaunchedEffect(incoming) {
        if (!incoming.isNullOrBlank()) { input = incoming; consumed(); runShield() }
    }

    fun retokenize(newExcluded: Set<Int>) {
        val r = result ?: return
        excluded = newExcluded
        val t = Vault.tokenize(r.original, r.entities.filterIndexed { i, _ -> i !in newExcluded }, vault)
        vault = t.vault; redacted = t.redacted
    }

    Scaffold(containerColor = Paper) { pad ->
        LazyColumn(
            Modifier.fillMaxSize().padding(pad).padding(horizontal = 16.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp),
            contentPadding = PaddingValues(vertical = 16.dp),
        ) {
            item {
                Text("Privacy Shield", fontSize = 24.sp, fontWeight = FontWeight.Bold)
                Text("Use any AI without handing it your secrets.", color = Color.Gray)
                Spacer(Modifier.height(8.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                    val (label, bg, fg) = when (device) {
                        "available" -> Triple("Gemini Nano ready", GreenBg, Green)
                        "downloadable", "downloading" -> Triple("Gemini Nano: $device", SandBg, Sand)
                        "checking" -> Triple("Checking…", SandBg, Sand)
                        else -> Triple("On-device unavailable: cloud fallback", SandBg, Sand)
                    }
                    Chip(label, bg, fg)
                    if (device == "downloadable") {
                        TextButton(onClick = {
                            scope.launch {
                                device = "downloading"
                                runCatching { engine.downloadDeviceModel() }
                                device = engine.deviceStatus()
                            }
                        }) { Text("Download") }
                    }
                }
            }

            item {
                Card("1  Paste anything sensitive") {
                    OutlinedTextField(input, { input = it }, Modifier.fillMaxWidth().heightIn(min = 140.dp),
                        textStyle = TextStyle(fontFamily = FontFamily.Monospace, fontSize = 13.sp),
                        placeholder = { Text("An email, a support ticket, a medical note…") })
                    OutlinedTextField(terms, { terms = it }, Modifier.fillMaxWidth(), singleLine = true,
                        label = { Text("Always protect these terms (comma-separated)") })
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Switch(aiScan, { aiScan = it }); Spacer(Modifier.width(8.dp))
                        Text("Contextual AI scan (on-device only)", fontSize = 13.sp)
                    }
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        OutlinedButton(onClick = { input = SAMPLE; terms = "Project Bluebird" }) { Text("Try a sample") }
                        Button(onClick = { scope.launch { runShield() } }, enabled = !busy && input.isNotBlank(), modifier = Modifier.weight(1f)) {
                            Text(if (busy) "Scanning on this phone…" else "Shield it")
                        }
                    }
                }
            }

            result?.let { r ->
                item {
                    Card("2  Review what gets protected") {
                        Note(
                            if (r.aiScanOnDevice) "◆ Contextual scan ran on-device with Gemini Nano."
                            else "▣ Pattern and policy rules only. Add names to the protected terms before using a cloud model.",
                            r.aiScanOnDevice,
                        )
                        val annotated = buildAnnotatedString {
                            var cur = 0
                            r.entities.forEachIndexed { i, e ->
                                append(r.original.substring(cur, e.start))
                                pushStringAnnotation("ent", i.toString())
                                withStyle(
                                    if (i in excluded) SpanStyle(textDecoration = TextDecoration.LineThrough, color = Color.Gray)
                                    else SpanStyle(background = typeColor(e.type).copy(alpha = 0.18f), color = typeColor(e.type), fontWeight = FontWeight.SemiBold),
                                ) { append(r.original.substring(e.start, e.end)) }
                                pop()
                                cur = e.end
                            }
                            append(r.original.substring(cur))
                        }
                        Label("Your text: tap a highlight to allow or protect it")
                        @Suppress("DEPRECATION")
                        ClickableText(annotated, style = TextStyle(fontFamily = FontFamily.Monospace, fontSize = 13.sp, lineHeight = 20.sp)) { off ->
                            annotated.getStringAnnotations("ent", off, off).firstOrNull()?.let {
                                val i = it.item.toInt()
                                retokenize(if (i in excluded) excluded - i else excluded + i)
                            }
                        }
                        Label("Safe to share: all any cloud AI will ever see")
                        Box(Modifier.fillMaxWidth().background(GreenBg, RoundedCornerShape(10.dp)).padding(10.dp)) {
                            Text(redacted, fontFamily = FontFamily.Monospace, fontSize = 13.sp)
                        }
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            OutlinedButton(onClick = { copy(ctx, redacted) }) { Text("Copy safe text") }
                            OutlinedButton(onClick = { share(ctx, redacted) }) { Text("Share to an AI app") }
                        }
                    }
                }
                item {
                    Card("3  Ask AI safely") {
                        Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            Task.entries.forEach { t ->
                                FilterChip(selected = task == t, onClick = { task = t }, label = { Text(t.label, fontSize = 12.sp) })
                            }
                        }
                        Button(onClick = {
                            scope.launch {
                                busy = true
                                try {
                                    answer = engine.assist(redacted, vault, task, isOnline(ctx))
                                } catch (e: LeakBlocked) {
                                    Toast.makeText(ctx, "Leak guard blocked ${e.leaks.size} sensitive value(s)", Toast.LENGTH_LONG).show()
                                } catch (e: Exception) {
                                    Toast.makeText(ctx, "AI request failed: ${e.message}", Toast.LENGTH_LONG).show()
                                } finally { busy = false }
                            }
                        }, enabled = !busy, modifier = Modifier.fillMaxWidth()) { Text(if (busy) "Thinking…" else "Ask AI safely") }
                        answer?.let { a ->
                            val dev = a.ran == Ran.ON_DEVICE
                            Chip(if (dev) "◆ Ran on-device · Gemini Nano" else "☁ Ran in cloud · ${a.model}", if (dev) GreenBg else BlueBg, if (dev) Green else Blue)
                            Text(a.reason, fontSize = 12.sp, color = Color.Gray)
                            Label("Answer with real values restored on this phone")
                            Text(a.restored, fontFamily = FontFamily.Monospace, fontSize = 13.sp)
                            OutlinedButton(onClick = { copy(ctx, a.restored) }) { Text("Copy answer") }
                        }
                    }
                }
            }

            item {
                Card("↺  Restore an answer from any AI") {
                    OutlinedTextField(restoreIn, { restoreIn = it }, Modifier.fillMaxWidth().heightIn(min = 90.dp),
                        placeholder = { Text("Paste an answer containing [PERSON_1]-style placeholders") })
                    val restored = Vault.rehydrate(restoreIn, vault)
                    if (restoreIn.isNotBlank()) {
                        Text(restored, fontFamily = FontFamily.Monospace, fontSize = 13.sp)
                        OutlinedButton(onClick = { copy(ctx, restored) }) { Text("Copy restored") }
                    }
                }
            }

            item { Text("Privacy ledger", fontWeight = FontWeight.Bold, fontSize = 16.sp) }
            items(ledger) { e ->
                val (lbl, bg, fg) = when (e.ran) {
                    Ran.ON_DEVICE -> Triple("◆ On-device", GreenBg, Green)
                    Ran.IN_CLOUD -> Triple("☁ Cloud · redacted only", BlueBg, Blue)
                    Ran.LOCAL_RULES -> Triple("▣ Local rules", SandBg, Sand)
                }
                Column(Modifier.fillMaxWidth().background(Color.White, RoundedCornerShape(10.dp)).padding(10.dp)) {
                    Chip(lbl, bg, fg)
                    Text(e.step, fontWeight = FontWeight.SemiBold)
                    Text(e.detail, fontSize = 13.sp, color = Color.DarkGray)
                    e.sentToCloud?.let { Text("Sent: $it", fontSize = 11.sp, fontFamily = FontFamily.Monospace, color = Blue) }
                }
            }
        }
    }
}

@Composable
private fun Card(title: String, content: @Composable ColumnScope.() -> Unit) {
    Column(
        Modifier.fillMaxWidth().background(Color.White, RoundedCornerShape(14.dp)).padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Text(title, fontWeight = FontWeight.Bold, fontSize = 16.sp)
        content()
    }
}

@Composable
private fun Chip(text: String, bg: Color, fg: Color) =
    Text(text, color = fg, fontSize = 12.sp, fontWeight = FontWeight.SemiBold,
        modifier = Modifier.background(bg, RoundedCornerShape(99.dp)).padding(horizontal = 10.dp, vertical = 4.dp))

@Composable
private fun Note(text: String, ok: Boolean) =
    Text(text, fontSize = 13.sp, color = if (ok) Green else Sand,
        modifier = Modifier.fillMaxWidth().background(if (ok) GreenBg else SandBg, RoundedCornerShape(10.dp)).padding(10.dp))

@Composable
private fun Label(text: String) = Text(text.uppercase(), fontSize = 11.sp, color = Color.Gray, letterSpacing = 0.6.sp)

private val SAMPLE = """
Hi team,

Quick update on the escalation from Maria Gonzalez at Northwind Health. She called about her son Daniel's asthma medication refill, which was denied twice. Patient ID: NW-448812, DOB: 03/14/2011.

She can be reached at maria.gonzalez@gmail.com or (312) 555-0187. Her address on file is 1842 W Fulton St, Chicago, IL 60612. She paid the copay with card 4111 1111 1111 1111.

Also, the integration is still failing in staging. Ravi said to use api_key=sk-proj-7Hq2LxT9vB4mN8pR3sW6yZ1a until Project Bluebird ships.

Can someone draft a reply to Maria apologising and explaining next steps?
Thanks, Jordan
""".trimIndent()
