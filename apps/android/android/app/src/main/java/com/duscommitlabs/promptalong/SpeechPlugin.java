package com.duscommitlabs.promptalong;

import android.Manifest;
import android.content.Intent;
import android.os.Bundle;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.util.ArrayList;

/**
 * Speech to text with the phone's own recogniser. It listens again after each pause until the page
 * says stop. Events: "text" {done, open} (everything since the start), "end" {problem}.
 */
@CapacitorPlugin(
    name = "Speech",
    permissions = { @Permission(alias = "microphone", strings = { Manifest.permission.RECORD_AUDIO }) }
)
public class SpeechPlugin extends Plugin {

    private SpeechRecognizer recognizer;
    private String language = "en-IN";
    private String done = "";
    private String open = "";
    private boolean wanted = false;
    private int failures = 0;

    @PluginMethod
    public void start(PluginCall call) {
        if (getPermissionState("microphone") != PermissionState.GRANTED) {
            requestPermissionForAlias("microphone", call, "afterPermission");
            return;
        }
        begin(call);
    }

    @PermissionCallback
    private void afterPermission(PluginCall call) {
        if (getPermissionState("microphone") == PermissionState.GRANTED) begin(call);
        else call.reject("not-allowed", "not-allowed");
    }

    private void begin(PluginCall call) {
        if (!SpeechRecognizer.isRecognitionAvailable(getContext())) {
            call.reject("unavailable", "unavailable");
            return;
        }
        String asked = call.getString("lang", "en-IN");
        getActivity().runOnUiThread(() -> {
            release();
            language = asked;
            done = "";
            open = "";
            failures = 0;
            wanted = true;
            listen();
            call.resolve();
        });
    }

    /** The words of the last sentence still arrive after this, then "end". */
    @PluginMethod
    public void stop(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            if (wanted && recognizer != null) {
                wanted = false;
                recognizer.stopListening();
            }
            call.resolve();
        });
    }

    private void listen() {
        if (recognizer == null) {
            recognizer = SpeechRecognizer.createSpeechRecognizer(getContext());
            recognizer.setRecognitionListener(new Listener());
        }
        Intent intent = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
        intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
        intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE, language);
        intent.putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true);
        intent.putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1);
        recognizer.startListening(intent);
    }

    private void release() {
        wanted = false;
        if (recognizer != null) {
            recognizer.destroy();
            recognizer = null;
        }
    }

    private void tell() {
        JSObject data = new JSObject();
        data.put("done", done);
        data.put("open", open);
        notifyListeners("text", data);
    }

    private void end(String problem) {
        release();
        JSObject data = new JSObject();
        data.put("problem", problem);
        notifyListeners("end", data);
    }

    private static String first(Bundle results) {
        ArrayList<String> list = results.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
        return list == null || list.isEmpty() || list.get(0) == null ? "" : list.get(0).trim();
    }

    @Override
    protected void handleOnPause() {
        super.handleOnPause();
        // the phone takes the microphone away from an app that is not on screen
        if (wanted) end("");
    }

    @Override
    protected void handleOnDestroy() {
        release();
        super.handleOnDestroy();
    }

    private class Listener implements RecognitionListener {

        @Override
        public void onPartialResults(Bundle results) {
            String text = first(results);
            if (text.isEmpty()) return;
            open = text;
            tell();
        }

        @Override
        public void onResults(Bundle results) {
            String text = first(results);
            if (text.isEmpty()) text = open;
            if (!text.isEmpty()) done = done.isEmpty() ? text : done + " " + text;
            open = "";
            failures = 0;
            tell();
            if (wanted) listen();
            else end("");
        }

        @Override
        public void onError(int error) {
            // what was heard before the error is kept
            if (!open.isEmpty()) {
                done = done.isEmpty() ? open : done + " " + open;
                open = "";
                tell();
            }
            boolean quiet = error == SpeechRecognizer.ERROR_NO_MATCH || error == SpeechRecognizer.ERROR_SPEECH_TIMEOUT;
            if (!wanted) end("");
            else if (quiet && ++failures < 6) listen();
            else if (quiet) end("");
            else if (error == SpeechRecognizer.ERROR_NETWORK || error == SpeechRecognizer.ERROR_NETWORK_TIMEOUT) end("network");
            else if (error == SpeechRecognizer.ERROR_AUDIO) end("audio-capture");
            else if (error == SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS) end("not-allowed");
            else if (error == 12 || error == 13) end("language-not-supported");
            else end("other");
        }

        @Override
        public void onReadyForSpeech(Bundle params) {}

        @Override
        public void onBeginningOfSpeech() {}

        @Override
        public void onRmsChanged(float rmsdB) {}

        @Override
        public void onBufferReceived(byte[] buffer) {}

        @Override
        public void onEndOfSpeech() {}

        @Override
        public void onEvent(int eventType, Bundle params) {}
    }
}
