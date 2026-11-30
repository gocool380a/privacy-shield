package dev.privacyshield.app.core

/**
 * Kotlin port of the shared Privacy Shield core (web/src/core). Same entity
 * types, same placeholder format, same rules, so a vault made on one platform
 * restores answers on another.
 */
enum class EntityType(val label: String) {
    PERSON("Person"), EMAIL("Email"), PHONE("Phone"), ADDRESS("Address"), ORG("Organization"),
    LOCATION("Location"), CARD("Card number"), SSN("Gov. ID"), IBAN("Bank account"), IP("IP address"),
    SECRET("Secret / API key"), ACCOUNT_ID("Account / record ID"), HEALTH("Health info"),
    DATE_OF_BIRTH("Date of birth"), CUSTOM("Policy term")
}

enum class Source { PATTERN, POLICY, AI }

data class Entity(val start: Int, val end: Int, val text: String, val type: EntityType, val source: Source)

private class PatternDef(
    val type: EntityType,
    val re: Regex,
    val group: Int = 0,
    val validate: (String) -> Boolean = { true },
)

object Detectors {
    private val PLACEHOLDER = Regex("^\\[[A-Z_]+_\\d+]$")

    fun luhn(num: String): Boolean {
        val d = num.filter { it.isDigit() }
        if (d.length !in 13..19) return false
        var sum = 0
        var dbl = false
        for (i in d.indices.reversed()) {
            var x = d[i] - '0'
            if (dbl) { x *= 2; if (x > 9) x -= 9 }
            sum += x; dbl = !dbl
        }
        return sum % 10 == 0
    }

    private fun ibanValid(raw: String): Boolean {
        val s = raw.replace(Regex("\\s+"), "").uppercase()
        if (s.length !in 15..34) return false
        val moved = s.substring(4) + s.substring(0, 4)
        var rem = 0
        for (ch in moved) {
            val code = if (ch in 'A'..'Z') (ch.code - 55).toString() else ch.toString()
            for (c in code) rem = (rem * 10 + (c - '0')) % 97
        }
        return rem == 1
    }

    private val PATTERNS = listOf(
        PatternDef(EntityType.SECRET, Regex("-----BEGIN [A-Z ]*PRIVATE KEY-----[\\s\\S]+?-----END [A-Z ]*PRIVATE KEY-----")),
        PatternDef(EntityType.SECRET, Regex("\\b(?:AKIA|ASIA)[0-9A-Z]{16}\\b")),
        PatternDef(EntityType.SECRET, Regex("\\bAIza[0-9A-Za-z_\\-]{35}\\b")),
        PatternDef(EntityType.SECRET, Regex("\\bgh[pousr]_[A-Za-z0-9]{36,}\\b")),
        PatternDef(EntityType.SECRET, Regex("\\bxox[abposr]-[A-Za-z0-9-]{10,}\\b")),
        PatternDef(EntityType.SECRET, Regex("\\bsk-(?:proj-|ant-)?[A-Za-z0-9_\\-]{20,}\\b")),
        PatternDef(EntityType.SECRET, Regex("\\b(?:sk|pk|rk)_(?:live|test)_[A-Za-z0-9]{16,}\\b")),
        PatternDef(EntityType.SECRET, Regex("\\beyJ[A-Za-z0-9_-]{10,}\\.[A-Za-z0-9_-]{10,}\\.[A-Za-z0-9_-]{10,}\\b")),
        PatternDef(
            EntityType.SECRET,
            Regex("(?i)\\b(?:password|passwd|pwd|secret|api[_-]?key|access[_-]?token|auth[_-]?token|token)\\s*[:=]\\s*[\"']?([^\\s\"',;]{6,})"),
            group = 1,
        ),
        PatternDef(EntityType.EMAIL, Regex("\\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\\.[A-Za-z]{2,}\\b")),
        PatternDef(EntityType.IBAN, Regex("\\b[A-Z]{2}\\d{2}(?: ?[A-Z0-9]{4}){2,7}(?: ?[A-Z0-9]{1,4})?\\b"), validate = ::ibanValid),
        PatternDef(EntityType.CARD, Regex("\\b(?:\\d[ -]?){12,18}\\d\\b"), validate = ::luhn),
        PatternDef(EntityType.SSN, Regex("\\b(?!000|666|9\\d\\d)\\d{3}-(?!00)\\d{2}-(?!0000)\\d{4}\\b")),
        PatternDef(
            EntityType.PHONE,
            Regex("(?<![\\w+])(?:\\+\\d{1,3}[\\s.-]?)?(?:\\(\\d{2,4}\\)[\\s.-]?|\\d{2,4}[\\s.-])\\d{3,4}[\\s.-]?\\d{3,4}(?!\\w)"),
            validate = { it.count(Char::isDigit) in 9..15 },
        ),
        PatternDef(
            EntityType.ADDRESS,
            Regex("\\b\\d{1,6}\\s+(?:[NSEW]\\.?\\s+)?(?:[A-Z][a-z]+\\s+){1,3}(?:St|Street|Ave|Avenue|Rd|Road|Blvd|Boulevard|Dr|Drive|Ln|Lane|Way|Ct|Court|Pl|Place|Terrace|Pkwy|Hwy)\\b\\.?(?:,?\\s+(?:Apt|Suite|Unit|#)\\s*\\w+)?(?:,\\s*[A-Z][a-zA-Z .]+,\\s*[A-Z]{2}\\s+\\d{5}(?:-\\d{4})?)?"),
        ),
        PatternDef(
            EntityType.IP, Regex("\\b(?:\\d{1,3}\\.){3}\\d{1,3}\\b"),
            validate = { s -> s.split('.').all { p -> p.toIntOrNull()?.let { it <= 255 && it.toString() == p } == true } },
        ),
        PatternDef(
            EntityType.DATE_OF_BIRTH,
            Regex("(?i)\\b(?:DOB|D\\.O\\.B\\.|date of birth|born(?: on)?)[:\\s]+(\\d{1,2}[/.-]\\d{1,2}[/.-]\\d{2,4}|\\d{4}-\\d{2}-\\d{2}|[A-Z][a-z]+ \\d{1,2},? \\d{4})"),
            group = 1,
        ),
        PatternDef(
            EntityType.ACCOUNT_ID,
            Regex("(?i)\\b(?:account|acct|policy|member|patient|MRN|case|customer|invoice|order)(?:\\s*(?:no\\.?|number|#|id))?[:#\\s]+([A-Z0-9][A-Z0-9-]{4,})\\b"),
            group = 1,
            validate = { s -> s.any(Char::isDigit) },
        ),
    )

    fun detect(text: String): List<Entity> = buildList {
        for (p in PATTERNS) {
            for (m in p.re.findAll(text)) {
                val g = m.groups[p.group] ?: continue
                val v = g.value
                if (v.isBlank() || PLACEHOLDER.matches(v.trim()) || !p.validate(v)) continue
                add(Entity(g.range.first, g.range.last + 1, v, p.type, Source.PATTERN))
            }
        }
    }

    fun findAll(text: String, term: String, type: EntityType, source: Source): List<Entity> {
        val t = term.trim()
        if (t.length < 2) return emptyList()
        val wordish = t.first().isLetterOrDigit() && t.last().isLetterOrDigit()
        val q = Regex.escape(t)
        val re = Regex(if (wordish) "\\b$q\\b" else q, RegexOption.IGNORE_CASE)
        return re.findAll(text).map { Entity(it.range.first, it.range.last + 1, it.value, type, source) }.toList()
    }

    private fun priority(s: Source) = when (s) { Source.PATTERN -> 3; Source.POLICY -> 2; Source.AI -> 1 }

    fun merge(all: List<Entity>): List<Entity> {
        val sorted = all.sortedWith(
            compareByDescending<Entity> { priority(it.source) }
                .thenByDescending { it.end - it.start }
                .thenBy { it.start },
        )
        val kept = mutableListOf<Entity>()
        for (e in sorted) if (kept.none { e.start < it.end && it.start < e.end }) kept += e
        return kept.sortedBy { it.start }
    }
}

object Vault {
    data class Tokenized(val redacted: String, val vault: Map<String, String>)

    private fun norm(s: String) = s.trim().replace(Regex("\\s+"), " ").lowercase()

    fun tokenize(text: String, entities: List<Entity>, existing: Map<String, String> = emptyMap()): Tokenized {
        val vault = existing.toMutableMap()
        val reverse = mutableMapOf<String, String>()
        val counters = mutableMapOf<String, Int>()
        val phRe = Regex("^\\[([A-Z_]+)_(\\d+)]$")
        for ((ph, v) in vault) {
            reverse[norm(v)] = ph
            phRe.find(ph)?.let { counters[it.groupValues[1]] = maxOf(counters[it.groupValues[1]] ?: 0, it.groupValues[2].toInt()) }
        }
        val sb = StringBuilder()
        var cursor = 0
        for (e in entities.sortedBy { it.start }) {
            if (e.start < cursor) continue
            sb.append(text, cursor, e.start)
            val ph = reverse.getOrPut(norm(e.text)) {
                val n = (counters[e.type.name] ?: 0) + 1
                counters[e.type.name] = n
                "[${e.type.name}_$n]".also { vault[it] = e.text }
            }
            sb.append(ph)
            cursor = e.end
        }
        sb.append(text.substring(cursor))
        return Tokenized(sb.toString(), vault)
    }

    private val RESTORE = Regex("\\\\?\\[?\\b([A-Z][A-Z_]*?)[_ ](\\d+)\\b\\\\?]?")

    fun rehydrate(text: String, vault: Map<String, String>): String =
        RESTORE.replace(text) { m -> vault["[${m.groupValues[1]}_${m.groupValues[2]}]"] ?: m.value }

    fun leaks(payload: String, vault: Map<String, String>): List<String> =
        vault.values.filter { it.length >= 3 && payload.contains(it, ignoreCase = true) }
}
