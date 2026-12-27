package at.brguard.app;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

/** Handles downloaded versions of the app's pages as files. Knows nothing about Android. */
final class Bundles {

    static final long MAX_SIZE = 60L * 1024 * 1024;

    private Bundles() {}

    /** Saves a stream and returns its SHA-256 as hex. */
    static String save(InputStream in, File to) throws IOException {
        MessageDigest digest;
        try {
            digest = MessageDigest.getInstance("SHA-256");
        } catch (NoSuchAlgorithmException e) {
            throw new IOException(e);
        }
        try (OutputStream out = new FileOutputStream(to)) {
            byte[] buffer = new byte[65536];
            long size = 0;
            for (int n; (n = in.read(buffer)) > 0; ) {
                size += n;
                if (size > MAX_SIZE) throw new IOException("The update is too large");
                digest.update(buffer, 0, n);
                out.write(buffer, 0, n);
            }
        }
        StringBuilder hex = new StringBuilder();
        for (byte b : digest.digest()) hex.append(String.format("%02x", b));
        return hex.toString();
    }

    /** Unpacks into a folder that only gets its final name once everything is there. */
    static void unpack(File zip, File folder) throws IOException {
        File part = new File(folder.getPath() + ".part");
        delete(part);
        delete(folder);
        String root = part.getCanonicalPath() + File.separator;
        long size = 0;
        try (ZipInputStream in = new ZipInputStream(new FileInputStream(zip))) {
            byte[] buffer = new byte[65536];
            for (ZipEntry entry; (entry = in.getNextEntry()) != null; ) {
                File file = new File(part, entry.getName());
                if (!(file.getCanonicalPath() + File.separator).startsWith(root)) throw new IOException("Unexpected path in the update");
                if (entry.isDirectory()) continue;
                File parent = file.getParentFile();
                if (!parent.isDirectory() && !parent.mkdirs()) throw new IOException("No space for the update");
                try (OutputStream out = new FileOutputStream(file)) {
                    for (int n; (n = in.read(buffer)) > 0; ) {
                        size += n;
                        if (size > 3 * MAX_SIZE) throw new IOException("The update is too large");
                        out.write(buffer, 0, n);
                    }
                }
            }
        }
        if (!new File(part, "index.html").isFile() || !part.renameTo(folder)) {
            delete(part);
            throw new IOException("The update is not complete");
        }
    }

    static void delete(File file) {
        File[] inside = file.listFiles();
        if (inside != null) for (File f : inside) delete(f);
        file.delete();
    }
}
