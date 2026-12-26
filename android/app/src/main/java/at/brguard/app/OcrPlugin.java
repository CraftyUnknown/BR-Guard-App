package at.brguard.app;

import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Rect;
import android.util.Base64;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.mlkit.vision.common.InputImage;
import com.google.mlkit.vision.text.Text;
import com.google.mlkit.vision.text.TextRecognition;
import com.google.mlkit.vision.text.TextRecognizer;
import com.google.mlkit.vision.text.latin.TextRecognizerOptions;

/** Reads text on the device with ML Kit. Takes a base64 JPEG, returns words with their boxes. */
@CapacitorPlugin(name = "Ocr")
public class OcrPlugin extends Plugin {

    private TextRecognizer recognizer;

    @Override
    public void load() {
        recognizer = TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS);
    }

    @PluginMethod
    public void recognize(PluginCall call) {
        Bitmap bitmap = null;
        try {
            byte[] bytes = Base64.decode(call.getString("image", ""), Base64.DEFAULT);
            bitmap = BitmapFactory.decodeByteArray(bytes, 0, bytes.length);
        } catch (IllegalArgumentException ignored) {
            // Not base64: reported below together with undecodable images.
        }
        if (bitmap == null) {
            call.reject("The image could not be decoded");
            return;
        }
        recognizer
            .process(InputImage.fromBitmap(bitmap, 0))
            .addOnSuccessListener((text) -> call.resolve(new JSObject().put("words", words(text))))
            .addOnFailureListener((e) -> call.reject("Text recognition failed", e));
    }

    private static JSArray words(Text text) {
        JSArray words = new JSArray();
        for (Text.TextBlock block : text.getTextBlocks()) {
            for (Text.Line line : block.getLines()) {
                for (Text.Element element : line.getElements()) {
                    Rect box = element.getBoundingBox();
                    if (box == null) continue;
                    JSObject word = new JSObject();
                    word.put("text", element.getText());
                    word.put("conf", Math.round(element.getConfidence() * 100));
                    word.put("x0", box.left);
                    word.put("y0", box.top);
                    word.put("x1", box.right);
                    word.put("y1", box.bottom);
                    words.put(word);
                }
            }
        }
        return words;
    }

    @Override
    protected void handleOnDestroy() {
        if (recognizer != null) recognizer.close();
    }
}
