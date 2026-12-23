// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
// SPDX-License-Identifier: GPL-3.0-or-later

package me.hallb.kabacus

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import org.json.JSONObject
import kotlin.math.abs

@Composable
internal fun OverviewActivity(title: String, labels: List<String>, chart: JSONObject) {
    val points = chart.rows("points")
    if (points.isEmpty()) return
    var showDetails by rememberSaveable { mutableStateOf(false) }
    val colors = MaterialTheme.colorScheme
    val legend = listOf(colors.primary, colors.onSurfaceVariant, colors.onSurface)
    val rtl = LocalLayoutDirection.current == LayoutDirection.Rtl
    ElevatedCard(Modifier.fillMaxWidth()) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Heading(title)
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                labels.forEachIndexed { index, label ->
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Canvas(Modifier.size(8.dp)) {
                            if (index == 2) drawCircle(legend[index]) else drawRect(legend[index])
                        }
                        Text(label, Modifier.padding(start = 4.dp), style = MaterialTheme.typography.labelMedium)
                    }
                }
            }
            Canvas(Modifier.fillMaxWidth().height(120.dp)) {
                val margin = 4.dp.toPx()
                fun y(position: Int) = margin + position.coerceIn(0, 1000) * (size.height - 2 * margin) / 1000f
                val zero = y(chart.optInt("zero", 500))
                val stride = size.width / points.size
                val bar = minOf(10.dp.toPx(), stride / 3)
                drawLine(colors.outline, Offset(0f, zero), Offset(size.width, zero), 1.dp.toPx())
                points.forEachIndexed { index, point ->
                    val positions = point.optJSONArray("positions") ?: return@forEachIndexed
                    val horizontalIndex = if (rtl) points.lastIndex - index else index
                    val center = stride * (horizontalIndex + 0.5f)
                    repeat(2) { series ->
                        val end = y(positions.optInt(series))
                        val left = if ((series == 0) != rtl) center - bar else center
                        drawRect(legend[series], Offset(left, minOf(zero, end)), Size(bar, abs(zero - end)))
                    }
                    drawCircle(legend[2], 3.dp.toPx(), Offset(center, y(positions.optInt(2))))
                }
            }
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                listOf(0, points.size / 2, points.lastIndex).distinct().forEach {
                    Text(points[it].str("month"), style = MaterialTheme.typography.labelSmall)
                }
            }
            TextButton(onClick = { showDetails = !showDetails }) {
                Text(if (showDetails) "Hide details" else "$title details")
            }
            if (showDetails) points.forEach { point ->
                var monthDetails by rememberSaveable(point.str("month")) { mutableStateOf(false) }
                TextButton(onClick = { monthDetails = !monthDetails }) { Text(point.str("month")) }
                if (monthDetails) {
                    val amounts = point.optJSONArray("amounts")
                    labels.forEachIndexed { index, label ->
                        val amount = amounts?.optJSONObject(index)?.str("text").orEmpty()
                        Entry(label, amount = amount)
                    }
                    point.rows("cash_details").forEach { row ->
                        Entry(row.str("name"), amount = row.money("amount"))
                    }
                }
            }
        }
    }
}
