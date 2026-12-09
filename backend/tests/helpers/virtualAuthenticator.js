import crypto from "node:crypto";


// ============================================
// ENCODING UTILITIES
// ============================================

const base64url = (value) =>
    Buffer.from(value).toString("base64url");

const sha256 = (value) =>
    crypto.createHash("sha256")
        .update(value)
        .digest();


// ============================================
// MINIMAL CBOR ENCODER
// ============================================

const encodeHeader = (major, value) => {

    if (!Number.isSafeInteger(value) || value < 0) {
        throw new Error("Invalid CBOR value");
    }

    if (value < 24) {
        return Buffer.from([
            (major << 5) | value
        ]);
    }

    if (value <= 255) {
        return Buffer.from([
            (major << 5) | 24,
            value
        ]);
    }

    if (value <= 65535) {
        const buffer = Buffer.alloc(3);

        buffer[0] = (major << 5) | 25;
        buffer.writeUInt16BE(value, 1);

        return buffer;
    }

    if (value <= 4294967295) {
        const buffer = Buffer.alloc(5);

        buffer[0] = (major << 5) | 26;
        buffer.writeUInt32BE(value, 1);

        return buffer;
    }

    throw new Error("Unsupported CBOR value");
};


const encodeCBOR = (value) => {

    if (Number.isInteger(value)) {

        return value >= 0
            ? encodeHeader(0, value)
            : encodeHeader(1, -1 - value);
    }

    if (Buffer.isBuffer(value)) {

        return Buffer.concat([
            encodeHeader(2, value.length),
            value
        ]);
    }

    if (typeof value === "string") {

        const encoded = Buffer.from(
            value,
            "utf8"
        );

        return Buffer.concat([
            encodeHeader(3, encoded.length),
            encoded
        ]);
    }

    if (Array.isArray(value)) {

        return Buffer.concat([
            encodeHeader(4, value.length),

            ...value.map(encodeCBOR)
        ]);
    }

    if (value instanceof Map) {

        const entries = [];

        for (const [key, item] of value) {
            entries.push(
                encodeCBOR(key),
                encodeCBOR(item)
            );
        }

        return Buffer.concat([
            encodeHeader(5, value.size),
            ...entries
        ]);
    }

    throw new Error("Unsupported CBOR type");
};


// ============================================
// CLIENT DATA
// ============================================

const createClientData = ({
    type,
    challenge,
    origin,
    crossOrigin = false
}) => Buffer.from(
    JSON.stringify({
        type,
        challenge,
        origin,
        crossOrigin
    }),
    "utf8"
);


// ============================================
// AUTHENTICATOR DATA
// ============================================

const createAuthenticatorData = ({
    rpID,
    counter,
    userPresent = true,
    userVerified = true,
    attestedData = null,
    backupEligible = false,
    backedUp = false
}) => {

    let flags = 0;

    if (userPresent) flags |= 0x01;
    if (userVerified) flags |= 0x04;
    if (backupEligible) flags |= 0x08;
    if (backedUp) flags |= 0x10;
    if (attestedData) flags |= 0x40;

    const header = Buffer.alloc(37);

    sha256(rpID).copy(header, 0);

    header[32] = flags;

    header.writeUInt32BE(counter, 33);

    return attestedData
        ? Buffer.concat([header, attestedData])
        : header;
};


// ============================================
// VIRTUAL AUTHENTICATOR
// ============================================

export const createVirtualAuthenticator = ({
    backupEligible = false,
    backedUp = false
} = {}) => {

    const { privateKey, publicKey } =
        crypto.generateKeyPairSync("ec", {
            namedCurve: "prime256v1"
        });

    const credentialId =
        crypto.randomBytes(32);

    const id = base64url(credentialId);

    const jwk = publicKey.export({
        format: "jwk"
    });

    const cosePublicKey = encodeCBOR(
        new Map([
            [1, 2],
            [3, -7],
            [-1, 1],

            [-2, Buffer.from(
                jwk.x,
                "base64url"
            )],

            [-3, Buffer.from(
                jwk.y,
                "base64url"
            )]
        ])
    );

    let userHandle = null;
    let counter = 0;


    // ========================================
    // REGISTRATION RESPONSE
    // ========================================

    const register = (
        options,
        overrides = {}
    ) => {

        userHandle = options.user.id;

        const clientDataJSON =
            createClientData({
                type: "webauthn.create",

                challenge:
                    overrides.challenge ??
                    options.challenge,

                origin:
                    overrides.origin ??
                    "http://localhost:5173",

                crossOrigin:
                    overrides.crossOrigin ?? false
            });

        const credentialLength =
            Buffer.alloc(2);

        credentialLength.writeUInt16BE(
            credentialId.length
        );

        const attestedData = Buffer.concat([
            Buffer.alloc(16),
            credentialLength,
            credentialId,
            cosePublicKey
        ]);

        const authenticatorData =
            createAuthenticatorData({

                rpID:
                    overrides.rpID ??
                    options.rp.id,

                counter: 0,

                userPresent:
                    overrides.userPresent ?? true,

                userVerified:
                    overrides.userVerified ?? true,

                backupEligible,

                backedUp,

                attestedData
            });

        const attestationObject = encodeCBOR(
            new Map([
                ["fmt", "none"],
                ["attStmt", new Map()],
                ["authData", authenticatorData]
            ])
        );

        return {
            id,
            rawId: id,

            type: "public-key",

            authenticatorAttachment:
                "platform",

            clientExtensionResults: {},

            response: {

                clientDataJSON:
                    base64url(clientDataJSON),

                attestationObject:
                    base64url(attestationObject),

                transports: ["internal"]
            }
        };
    };


    // ========================================
    // SIGNED AUTHENTICATION RESPONSE
    // ========================================

    const authenticate = (
        options,
        overrides = {}
    ) => {

        counter = overrides.counter ??
            counter + 1;

        const clientDataJSON =
            createClientData({

                type: "webauthn.get",

                challenge:
                    overrides.challenge ??
                    options.challenge,

                origin:
                    overrides.origin ??
                    "http://localhost:5173",

                crossOrigin:
                    overrides.crossOrigin ?? false
            });

        const authenticatorData =
            createAuthenticatorData({

                rpID:
                    overrides.rpID ??
                    options.rpId,

                counter,

                userPresent:
                    overrides.userPresent ?? true,

                userVerified:
                    overrides.userVerified ?? true,

                backupEligible,

                backedUp:
                    overrides.backedUp ?? backedUp
            });

        const signedData = Buffer.concat([
            authenticatorData,
            sha256(clientDataJSON)
        ]);

        let signature = crypto.sign(
            "sha256",
            signedData,
            privateKey
        );

        if (overrides.invalidSignature) {

            signature = Buffer.from(signature);

            signature[signature.length - 1] ^= 1;
        }

        return {
            id,
            rawId: id,

            type: "public-key",

            authenticatorAttachment:
                "platform",

            clientExtensionResults: {},

            response: {

                clientDataJSON:
                    base64url(clientDataJSON),

                authenticatorData:
                    base64url(authenticatorData),

                signature:
                    base64url(signature),

                userHandle:
                    overrides.userHandle === undefined
                        ? userHandle
                        : overrides.userHandle
            }
        };
    };


    return {
        credentialId: id,

        register,

        authenticate,

        getCounter: () => counter
    };
};