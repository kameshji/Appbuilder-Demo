package com.appbuilder.personal.phone;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.List;

/**
 * The release build trusts the system's certificate authorities and nothing else, over https only. The test gateway of
 * the emulator check (scripts/exit-check/personal-c7-android.mjs) is trusted by a DEBUG build made for that check, and
 * only by it: these tests read the files a release build is made of and fail when a way in for a test appears there.
 */
public class ReleaseNetworkTest {
    /** the tests run in phone/android/app */
    private static File file(String path) {
        File f = new File(path);
        return f.exists() ? f : new File("app", path);
    }

    private static String text(String path) throws Exception {
        return new String(Files.readAllBytes(file(path).toPath()), StandardCharsets.UTF_8);
    }

    /** the file without its comments and without white space */
    private static String bare(String xml) {
        return xml.replaceAll("(?s)<!--.*?-->", "").replaceAll("\\s+", "");
    }

    private static void files(File dir, List<String> out) {
        File[] list = dir.listFiles();
        if (list == null) return;
        for (File f : list) {
            if (f.isDirectory()) files(f, out);
            else out.add(f.getPath().replace('\\', '/'));
        }
    }

    @Test
    public void theReleaseRulesAreTheSystemsAuthoritiesOverHttpsAndNothingElse() throws Exception {
        assertEquals("<?xmlversion=\"1.0\"encoding=\"utf-8\"?><network-security-config><base-configcleartextTrafficPermitted=\"false\"><trust-anchors><certificatessrc=\"system\"/></trust-anchors></base-config></network-security-config>",
            bare(text("src/main/res/xml/network.xml")));
        String manifest = text("src/main/AndroidManifest.xml");
        assertTrue(manifest.contains("android:networkSecurityConfig=\"@xml/network\""));
        assertTrue(manifest.contains("android:usesCleartextTraffic=\"false\""));
        assertFalse("the release build is not debuggable", manifest.contains("android:debuggable"));
    }

    /** the home-screen widgets' descriptions (res/xml): an appwidget-provider each, never network rules */
    private static final List<String> WIDGETS = java.util.Arrays.asList("widget_today_info.xml", "widget_tray_info.xml");

    @Test
    public void theWidgetFilesDescribeWidgetsOnly() throws Exception {
        for (String w : WIDGETS) {
            String x = bare(text("src/main/res/xml/" + w));
            assertTrue(w, x.contains("<appwidget-provider"));
            assertFalse(w, x.contains("network-security-config") || x.contains("certificates") || x.contains("domain"));
        }
    }

    @Test
    public void noCertificateAndNoOtherRulesAreInWhatAReleaseIsMadeOf() {
        List<String> main = new ArrayList<>();
        files(file("src/main/res"), main);
        assertFalse(main.isEmpty());
        for (String f : main) {
            assertFalse(f, f.contains("/raw/"));
            assertFalse(f, f.matches("(?i).*\\.(pem|crt|cer|der|p12|pfx|bks|jks)$"));
            // network rules only in network.xml; the others: no backup, the app icon's shortcuts, the widgets (no network rules)
            if (f.contains("/xml/")) assertTrue(f, f.endsWith("/xml/network.xml") || f.endsWith("/xml/no_transfer.xml") || f.endsWith("/xml/shortcuts.xml") || WIDGETS.contains(f.substring(f.lastIndexOf('/') + 1)));
        }
        assertFalse("a release has no resources of its own", file("src/release").exists());
        // the debug build's own rules as they are committed: the release's, plus plain http to this device itself
        List<String> debug = new ArrayList<>();
        files(file("src/debug"), debug);
        assertEquals(1, debug.size());
        assertTrue(debug.get(0).endsWith("src/debug/res/xml/network.xml"));
    }

    @Test
    public void theSwitchForTheTestGatewayReachesTheDebugBuildOnly() throws Exception {
        String gradle = text("build.gradle").replaceAll("(?m)^\\s*//.*$", "");
        assertEquals("the switch is read in one place", 1, gradle.split("abTestGatewayRes", -1).length - 1);
        assertEquals("and used in one place (named where it is read, tested and used)", 3, gradle.split("testGatewayRes", -1).length - 1);
        String used = gradle.substring(gradle.indexOf("sourceSets {"), gradle.indexOf("buildTypes {")).replaceAll("\\s+", "");
        assertEquals("sourceSets{debug{if(testGatewayRes)res.srcDirs=[testGatewayRes]}}", used);
        assertFalse(gradle.contains("debuggable"));
        // the committed debug rules name no certificate either: the test authority exists only in a folder a check makes
        String debug = bare(text("src/debug/res/xml/network.xml"));
        assertFalse(debug.contains("@raw") || debug.contains("debug-overrides") || debug.contains("src=\"user\""));
        // and the app's own code asks for https and has no switch for trust
        String http = text("src/main/java/com/appbuilder/personal/phone/GatewayHttp.java");
        assertTrue(http.contains("if (!url.startsWith(\"https://\")) throw"));
        assertFalse(http.contains("TrustManager") || http.contains("HostnameVerifier") || http.contains("BuildConfig"));
        assertTrue(Cloud.gatewayAddress("https://gateway.example"));
        assertFalse(Cloud.gatewayAddress("http://gateway.example"));
    }
}
