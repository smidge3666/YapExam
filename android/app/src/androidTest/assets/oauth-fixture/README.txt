These files are a public, disposable self-signed TLS test certificate and key.
The certificate has an IP subject alternative name of 127.0.0.1. They are
packaged only in the Android instrumentation test APK, trusted only by the
isolated test client, and must never be used for real services or installed
into system trust. The server binds only to device loopback.
