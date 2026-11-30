package app.crynta.terax.companion

import android.content.Context
import android.graphics.Typeface
import android.os.Build
import android.view.View
import android.view.WindowInsets
import android.widget.TextView

internal fun Context.dp(value: Int): Int = (value * resources.displayMetrics.density + 0.5f).toInt()

internal fun Context.logTextView(): TextView {
    val view = TextView(this)
    view.typeface = Typeface.MONOSPACE
    view.textSize = 12f
    view.setTextIsSelectable(true)
    return view
}

// Targeting SDK 35 makes windows edge to edge on Android 15, where adjustResize no longer
// resizes the content, so the root view pads itself for the system bars and the keyboard.
internal fun View.padForSystemInsets() {
    val baseLeft = paddingLeft
    val baseTop = paddingTop
    val baseRight = paddingRight
    val baseBottom = paddingBottom
    setOnApplyWindowInsetsListener { view, insets ->
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            val types = WindowInsets.Type.systemBars() or
                WindowInsets.Type.displayCutout() or
                WindowInsets.Type.ime()
            val bars = insets.getInsets(types)
            view.setPadding(
                baseLeft + bars.left,
                baseTop + bars.top,
                baseRight + bars.right,
                baseBottom + bars.bottom,
            )
            WindowInsets.CONSUMED
        } else {
            padForLegacyInsets(view, insets, baseLeft, baseTop, baseRight, baseBottom)
        }
    }
}

@Suppress("DEPRECATION")
private fun padForLegacyInsets(
    view: View,
    insets: WindowInsets,
    left: Int,
    top: Int,
    right: Int,
    bottom: Int,
): WindowInsets {
    view.setPadding(
        left + insets.systemWindowInsetLeft,
        top + insets.systemWindowInsetTop,
        right + insets.systemWindowInsetRight,
        bottom + insets.systemWindowInsetBottom,
    )
    return insets.consumeSystemWindowInsets()
}
