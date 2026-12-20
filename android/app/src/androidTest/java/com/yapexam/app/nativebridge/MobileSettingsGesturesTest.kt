package com.yapexam.app.nativebridge

import android.content.Intent
import android.provider.Settings
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.yapexam.app.MainActivity
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class MobileSettingsGesturesTest {
    private val instrument = InstrumentationRegistry.getInstrumentation()
    private val context = instrument.targetContext

    @Test
    fun interactiveDrawerSettingsAndProviderSheets() {
        assumeTrue("Explicit isolated offline fixture only",
            context.packageName == "com.yapexam.app.oauthfixture" &&
                InstrumentationRegistry.getArguments().getString("mobileGestureFixture") == "true")
        assertEquals("Enable airplane mode", 1,
            Settings.Global.getInt(context.contentResolver, Settings.Global.AIRPLANE_MODE_ON, 0))
        val activity = instrument.startActivitySync(Intent(context, MainActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) as MainActivity
        fun yes(expression: String) = js(activity, expression) == "true"
        fun click(selector: String) {
            assertTrue("Missing $selector", yes("(() => {const b=document.querySelector('$selector'); if(!b || b.disabled) return false;b.click();return true;})()"))
        }
        fun selected(tab: String) = yes("document.querySelector('.settings-nav [aria-selected=true]')?.dataset.settingsTab==='$tab'")
        try {
            waitFor("Mobile home not loaded or focused", 40_000) {
                hasFocus(activity) && yes("""
                    document.hasFocus() && !document.hidden &&
                    Boolean(document.querySelector('.home-hero')) &&
                    Boolean(document.querySelector('.app-frame.rail-collapsed')) &&
                    !document.querySelector('.app-shell[inert]') &&
                    [...document.querySelectorAll('.app-shell,.home-hero')]
                        .every(e=>e.getAnimations().every(a=>a.playState!=='running'))
                """)
            }
            val drawer = "document.querySelector('.app-frame')"
            drag(activity, ".home-hero", 40f) {
                waitFor("Drawer did not track a partial drag") {
                    yes("$drawer.dataset.drawerMotion==='drag' && Number($drawer.style.getPropertyValue('--drawer-progress'))>0 && $drawer.classList.contains('rail-collapsed')")
                }
            }
            waitFor("Drawer did not settle closed") { yes("!$drawer.dataset.drawerMotion && $drawer.classList.contains('rail-collapsed')") }
            drag(activity, ".home-hero", 145f) {
                waitFor("Drawer did not track full drag") { yes("$drawer.dataset.drawerMotion==='drag'") }
            }
            waitFor("Drawer did not open") { yes("!$drawer.dataset.drawerMotion && !$drawer.classList.contains('rail-collapsed')") }
            click(".sidebar-footer button")
            waitFor("Settings not open or still transitioning") {
                selected("appearance") && yes("[...document.querySelectorAll('.settings-window,.settings-backdrop')].every(e=>e.getAnimations().every(a=>a.playState!=='running'))")
            }
            val pager = "document.querySelector('.settings-pager')"
            drag(activity, ".settings-current", -40f) {
                waitFor("Settings did not track current pane and tab indicator") {
                    yes("$pager.dataset.paging==='drag' && document.querySelectorAll('.settings-content[role=tabpanel]').length===1 && !document.querySelector('.settings-preview') && Boolean(document.querySelector('.settings-nav [data-swipe-destination]')) && parseFloat($pager.style.getPropertyValue('--settings-offset'))<0")
                }
            }
            waitFor("Partial Settings drag changed tab") { selected("appearance") && yes("!$pager.dataset.paging") }
            drag(activity, ".settings-current", -145f, cancel = true) {
                waitFor("Settings drag not active before cancel") { yes("$pager.dataset.paging==='drag'") }
            }
            waitFor("Cancelled Settings drag changed tab") { selected("appearance") && yes("!$pager.dataset.paging") }
            drag(activity, ".settings-current", -145f) {
                waitFor("Full Settings drag not active") { yes("$pager.dataset.paging==='drag'") }
            }
            waitFor("Settings did not navigate to Models") { selected("models") && yes("!$pager.dataset.paging") }
            drag(activity, ".settings-current", -145f) {
                waitFor("Second Settings drag not active") { yes("$pager.dataset.paging==='drag'") }
            }
            waitFor("Settings did not navigate to Providers") { selected("providers") }
            click(".provider-add-menu button")
            click(".provider-add-options button:last-child")
            waitFor("Custom provider dialog not open") { yes("Boolean(document.querySelector('dialog.provider-modal[open]'))") }
            val modal = "document.querySelector('dialog.provider-modal')"
            drag(activity, ".provider-modal .modal-header", 0f, 40f) {
                waitFor("Provider did not follow finger") { yes("$modal.dataset.sheetMotion==='drag' && parseFloat($modal.style.getPropertyValue('--provider-drag'))>0") }
            }
            waitFor("Partial provider drag dismissed") { yes("$modal?.open===true && !$modal.dataset.sheetMotion") }
            drag(activity, ".provider-modal .modal-header", 0f, 250f) {
                waitFor("Provider full drag not active") { yes("$modal.dataset.sheetMotion==='drag'") }
            }
            waitFor("Provider did not dismiss") { yes("!document.querySelector('dialog.provider-modal')") }
            // An unsaved new schema must not expose or mount Debug before approval.
            click(".settings-nav [data-settings-tab=schemas]")
            waitFor("Schemas not open") { selected("schemas") }
            click(".schema-workspace .panel-head .icon-button")
            waitFor("New schema missing") { yes("Boolean(document.querySelector('.schema-id-input'))") }
            js(activity, "document.activeElement.blur(); true")
            drag(activity, ".schema-workspace .panel-head", -145f) {
                assertTrue("Guarded destination must not mount on touchmove",
                    selected("schemas") && yes("$pager.dataset.paging==='drag' && document.querySelectorAll('.settings-content[role=tabpanel]').length===1 && !document.querySelector('.settings-preview')"))
            }
            waitFor("Swipe bypassed schema departure guard") { selected("schemas") && yes("Boolean(document.querySelector('.schema-discard-dialog')) && !$pager.dataset.paging") }
            click(".schema-discard-dialog [data-mobile-back]")
            assertTrue("Keep editing lost draft", selected("schemas") && yes("Boolean(document.querySelector('.schema-id-input'))"))
        } finally {
            instrument.runOnMainSync { activity.finish() }
        }
    }
}
