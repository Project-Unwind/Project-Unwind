import assert from "node:assert/strict";
import test from "node:test";
import crypto from "node:crypto";
import dotenv from "dotenv";

import {
    createVirtualAuthenticator
} from "../helpers/virtualAuthenticator.js";

dotenv.config();

const EXPECTED_DB_HOST =
    "ep-lucky-fire-aod5nz60-pooler.c-2.ap-southeast-1.aws.neon.tech";


test(
    "M4 Expert Passkey Integration",
    {
        skip:
            process.env.BOOKING_INTEGRATION_TESTS !== "true",

        timeout: 600000
    },

    async (t) => {

        // ====================================
        // DATABASE SAFETY
        // ====================================

        assert.notEqual(
            process.env.NODE_ENV,
            "production"
        );

        assert.equal(
            new URL(process.env.DATABASE_URL).hostname,
            EXPECTED_DB_HOST
        );

        assert.equal(
            process.env.BOOKING_TEST_DB_HOST,
            EXPECTED_DB_HOST
        );


        // ====================================
        // IMPORT SERVICES
        // ====================================

        const { default: pool } =
            await import(
                "../../src/config/database.js"
            );

        const { createPasswordHash } =
            await import(
                "../../src/services/password.service.js"
            );

        const {
            loginExpert,
            refreshExpertSession
        } = await import(
            "../../src/services/booking/expertAuth.service.js"
        );

        const {
            generateExpertPasskeyRegistration,
            verifyExpertPasskeyRegistration
        } = await import(
            "../../src/services/booking/expertPasskeyRegistration.service.js"
        );

        const {
            generateExpertPasskeyAuthentication,
            verifyExpertPasskeyAuthentication
        } = await import(
            "../../src/services/booking/expertPasskeyAuthentication.service.js"
        );

        const {
            getExpertPasskeys,
            updateExpertPasskeyName,
            removeExpertPasskey
        } = await import(
            "../../src/services/booking/expertPasskeyManagement.service.js"
        );

        const {
            getExpertWebAuthnConfig,
            hashExpertWebAuthnChallenge
        } = await import(
            "../../src/utils/booking/expertWebAuthn.js"
        );

        const {
            verifyExpertAccessToken
        } = await import(
            "../../src/utils/booking/expertTokens.js"
        );

        const {
            findAuthenticatedExpertSession
        } = await import(
            "../../src/models/booking/expertSession.model.js"
        );


        const config =
            getExpertWebAuthnConfig();

        const runId =
            crypto.randomBytes(5)
                .toString("hex");

        const password =
            "SyntheticPasskey2026!";

        const createdUserIds = [];


        // ====================================
        // AUTOMATIC CLEANUP
        // ====================================

        t.after(async () => {

            try {

                if (createdUserIds.length) {

                    await pool.query(
                        `
                        DELETE FROM booking_expert_auth_sessions
                        WHERE expert_id IN (
                            SELECT expert_id
                            FROM booking_experts
                            WHERE user_id = ANY($1::uuid[])
                        )
                        `,
                        [createdUserIds]
                    );

                    await pool.query(
                        `
                        DELETE FROM booking_experts
                        WHERE user_id = ANY($1::uuid[])
                        `,
                        [createdUserIds]
                    );

                    const result = await pool.query(
                        `
                        DELETE FROM users
                        WHERE user_id = ANY($1::uuid[])
                          AND email LIKE '%@example.invalid'
                        `,
                        [createdUserIds]
                    );

                    assert.equal(
                        result.rowCount,
                        createdUserIds.length
                    );

                    console.log(
                        `[CLEANUP] ${result.rowCount} synthetic users removed`
                    );
                }

            } finally {
                await pool.end();
            }
        });


        // ====================================
        // SYNTHETIC EXPERT FIXTURE
        // ====================================

        const createExpert = async (label) => {

            const username =
                `m4_${label}_${runId}`;

            const passwordHash =
                await createPasswordHash(password);

            const { rows: users } =
                await pool.query(
                    `
                    INSERT INTO users (
                        email,
                        username,
                        password_hash,
                        role,
                        account_status,
                        email_verified
                    )
                    VALUES (
                        $1, $2, $3,
                        'user', 'active', TRUE
                    )
                    RETURNING
                        user_id,
                        email_identity_version
                    `,
                    [
                        `${username}@example.invalid`,
                        username,
                        passwordHash
                    ]
                );

            const user = users[0];

            createdUserIds.push(user.user_id);

            const { rows: experts } =
                await pool.query(
                    `
                    INSERT INTO booking_experts (
                        user_id,
                        expert_username,
                        expert_password_hash,
                        onboarding_status,
                        display_name,
                        verified_email_version,
                        is_listed
                    )
                    VALUES (
                        $1, $2, $3,
                        'active', $4, $5, FALSE
                    )
                    RETURNING expert_id
                    `,
                    [
                        user.user_id,
                        username,
                        passwordHash,
                        `Synthetic ${label}`,
                        user.email_identity_version
                    ]
                );

            return {
                expertId: experts[0].expert_id,
                userId: user.user_id,
                username
            };
        };


        const expert =
            await createExpert("primary");

        const otherExpert =
            await createExpert("secondary");

        const passwordAuth =
            await loginExpert({
                username: expert.username,
                password
            });

        const otherAuth =
            await loginExpert({
                username: otherExpert.username,
                password
            });

        const context = {
            expertId: expert.expertId,
            sessionId: passwordAuth.sessionId
        };

        const otherContext = {
            expertId: otherExpert.expertId,
            sessionId: otherAuth.sessionId
        };

        const authenticator =
            createVirtualAuthenticator();

        const registrationOptions = () =>
            generateExpertPasskeyRegistration({
                ...context,
                password
            });

        const authenticationOptions = () =>
            generateExpertPasskeyAuthentication({
                username: expert.username
            });

        const expectError = (
            callback,
            statusCode
        ) => assert.rejects(
            callback,
            error => error.statusCode === statusCode
        );

        const getCredential = async () => {

            const { rows } = await pool.query(
                `
                SELECT *
                FROM booking_expert_passkeys
                WHERE expert_id = $1
                  AND credential_id = $2
                `,
                [
                    expert.expertId,
                    authenticator.credentialId
                ]
            );

            return rows[0];
        };

        let options;
        let registrationResponse;
        let registeredPasskey;
        let assertion;
        let passkeyAuth;
        let refreshedAuth;


        // ====================================
        // CONFIGURATION
        // ====================================

        await t.test(
            "01 - WebAuthn configuration valid",
            () => {

                assert.ok(config.rpName);
                assert.ok(config.rpID);
                assert.ok(config.origin);
            }
        );


        // ====================================
        // REGISTRATION OPTIONS
        // ====================================

        await t.test(
            "02 - Incorrect password rejected",
            async () => {

                await expectError(
                    () =>
                        generateExpertPasskeyRegistration({
                            ...context,
                            password: "IncorrectPassword!"
                        }),
                    401
                );
            }
        );

        await t.test(
            "03 - Invalid session rejected",
            async () => {

                await expectError(
                    () =>
                        generateExpertPasskeyRegistration({
                            ...context,
                            sessionId: crypto.randomUUID(),
                            password
                        }),
                    401
                );
            }
        );

        await t.test(
            "04 - Registration options generated",
            async () => {

                options =
                    await registrationOptions();

                assert.equal(
                    options.rp.id,
                    config.rpID
                );

                assert.equal(
                    options.challenge.length,
                    43
                );

                assert.equal(
                    options.authenticatorSelection
                        .userVerification,
                    "required"
                );

                assert.equal(
                    options.authenticatorSelection
                        .residentKey,
                    "required"
                );

                assert.equal(
                    options.attestation,
                    "none"
                );
            }
        );

        await t.test(
            "05 - Challenge stored as hash and bound to session",
            async () => {

                const { rows } = await pool.query(
                    `
                    SELECT *
                    FROM booking_expert_auth_challenges
                    WHERE challenge_hash = $1
                    `,
                    [
                        hashExpertWebAuthnChallenge(
                            options.challenge
                        )
                    ]
                );

                const challenge = rows[0];

                assert.ok(challenge);

                assert.notEqual(
                    challenge.challenge_hash,
                    options.challenge
                );

                assert.equal(
                    challenge.expert_id,
                    expert.expertId
                );

                assert.equal(
                    challenge.session_id,
                    context.sessionId
                );

                assert.equal(
                    challenge.challenge_type,
                    "passkey_registration"
                );

                assert.equal(
                    challenge.consumed_at,
                    null
                );

                assert.equal(
                    new Date(challenge.expires_at) -
                    new Date(challenge.created_at),
                    300000
                );
            }
        );


        // ====================================
        // CRYPTOGRAPHIC REGISTRATION
        // ====================================

        await t.test(
            "06 - Valid WebAuthn registration succeeds",
            async () => {

                registrationResponse =
                    authenticator.register(
                        options,
                        {
                            origin: config.origin
                        }
                    );

                registeredPasskey =
                    await verifyExpertPasskeyRegistration({
                        ...context,

                        response:
                            registrationResponse,

                        deviceName:
                            "Virtual Test Device"
                    });

                assert.ok(
                    registeredPasskey.passkeyId
                );

                assert.equal(
                    registeredPasskey.deviceName,
                    "Virtual Test Device"
                );
            }
        );

        await t.test(
            "07 - Credential stored correctly",
            async () => {

                const credential =
                    await getCredential();

                assert.ok(credential);

                assert.equal(
                    credential.passkey_id,
                    registeredPasskey.passkeyId
                );

                assert.equal(
                    credential.expert_id,
                    expert.expertId
                );

                assert.ok(
                    Buffer.isBuffer(
                        credential.public_key
                    )
                );

                assert.equal(
                    Number(credential.counter),
                    0
                );

                assert.equal(
                    credential.revoked_at,
                    null
                );
            }
        );

        await t.test(
            "08 - Registration response exposes no public key",
            () => {

                assert.equal(
                    registeredPasskey.public_key,
                    undefined
                );

                assert.equal(
                    registeredPasskey.credential_id,
                    undefined
                );
            }
        );

        await t.test(
            "09 - Registration challenge replay rejected",
            async () => {

                await expectError(
                    () =>
                        verifyExpertPasskeyRegistration({
                            ...context,
                            response:
                                registrationResponse
                        }),
                    400
                );
            }
        );

        await t.test(
            "10 - Registered credential included in exclusion list",
            async () => {

                const next =
                    await registrationOptions();

                assert.ok(
                    next.excludeCredentials.some(
                        item =>
                            item.id ===
                            authenticator.credentialId
                    )
                );
            }
        );


        // ====================================
        // AUTHENTICATION
        // ====================================

        await t.test(
            "11 - Authentication options contain registered credential",
            async () => {

                options =
                    await authenticationOptions();

                assert.equal(
                    options.rpId,
                    config.rpID
                );

                assert.equal(
                    options.userVerification,
                    "required"
                );

                assert.ok(
                    options.allowCredentials.some(
                        item =>
                            item.id ===
                            authenticator.credentialId
                    )
                );
            }
        );

        await t.test(
            "12 - Signed passkey authentication succeeds",
            async () => {

                assertion =
                    authenticator.authenticate(
                        options,
                        {
                            origin: config.origin
                        }
                    );

                passkeyAuth =
                    await verifyExpertPasskeyAuthentication({
                        response: assertion,

                        device: {
                            deviceName:
                                "Virtual Authenticator"
                        }
                    });

                assert.ok(
                    passkeyAuth.accessToken
                );

                assert.ok(
                    passkeyAuth.refreshToken
                );

                assert.equal(
                    passkeyAuth.expert.expertId,
                    expert.expertId
                );
            }
        );

        await t.test(
            "13 - Passkey access token contains correct identity",
            () => {

                const claims =
                    verifyExpertAccessToken(
                        passkeyAuth.accessToken
                    );

                assert.equal(
                    claims.sub,
                    expert.expertId
                );

                assert.equal(
                    claims.sid,
                    passkeyAuth.sessionId
                );
            }
        );

        await t.test(
            "14 - Session linked to correct passkey",
            async () => {

                const { rows } = await pool.query(
                    `
                    SELECT *
                    FROM booking_expert_auth_sessions
                    WHERE session_id = $1
                    `,
                    [passkeyAuth.sessionId]
                );

                const session = rows[0];

                assert.equal(
                    session.authentication_method,
                    "passkey"
                );

                assert.equal(
                    session.passkey_id,
                    registeredPasskey.passkeyId
                );
            }
        );

        await t.test(
            "15 - Authenticator counter and last-used time updated",
            async () => {

                const credential =
                    await getCredential();

                assert.equal(
                    Number(credential.counter),
                    authenticator.getCounter()
                );

                assert.ok(
                    credential.last_used_at
                );
            }
        );

        await t.test(
            "16 - Authentication challenge replay rejected",
            async () => {

                await expectError(
                    () =>
                        verifyExpertPasskeyAuthentication({
                            response: assertion
                        }),
                    401
                );
            }
        );

        await t.test(
            "17 - Passkey session supports refresh rotation",
            async () => {

                refreshedAuth =
                    await refreshExpertSession(
                        passkeyAuth.refreshToken
                    );

                assert.equal(
                    refreshedAuth.sessionId,
                    passkeyAuth.sessionId
                );

                assert.notEqual(
                    refreshedAuth.refreshToken,
                    passkeyAuth.refreshToken
                );
            }
        );


        // ====================================
        // CREDENTIAL MANAGEMENT
        // ====================================

        await t.test(
            "18 - Expert can list registered passkeys",
            async () => {

                const passkeys =
                    await getExpertPasskeys(context);

                assert.equal(passkeys.length, 1);

                assert.equal(
                    passkeys[0].passkeyId,
                    registeredPasskey.passkeyId
                );

                assert.equal(
                    passkeys[0].isUsable,
                    true
                );
            }
        );

        await t.test(
            "19 - Current passkey identified correctly",
            async () => {

                const passkeys =
                    await getExpertPasskeys({
                        expertId: expert.expertId,

                        sessionId:
                            passkeyAuth.sessionId
                    });

                assert.equal(
                    passkeys[0].isCurrent,
                    true
                );
            }
        );

        await t.test(
            "20 - Expert can rename passkey",
            async () => {

                const updated =
                    await updateExpertPasskeyName({
                        ...context,

                        passkeyId:
                            registeredPasskey.passkeyId,

                        deviceName:
                            "Renamed Test Device"
                    });

                assert.equal(
                    updated.deviceName,
                    "Renamed Test Device"
                );
            }
        );

        await t.test(
            "21 - Cross-expert rename rejected",
            async () => {

                await expectError(
                    () =>
                        updateExpertPasskeyName({
                            ...otherContext,

                            passkeyId:
                                registeredPasskey.passkeyId,

                            deviceName:
                                "Unauthorized Rename"
                        }),
                    404
                );
            }
        );

        await t.test(
            "22 - Cross-expert revocation rejected",
            async () => {

                await expectError(
                    () =>
                        removeExpertPasskey({
                            ...otherContext,

                            passkeyId:
                                registeredPasskey.passkeyId,

                            password
                        }),
                    404
                );
            }
        );

        await t.test(
            "23 - Incorrect revocation password rejected",
            async () => {

                await expectError(
                    () =>
                        removeExpertPasskey({
                            ...context,

                            passkeyId:
                                registeredPasskey.passkeyId,

                            password:
                                "IncorrectPassword!"
                        }),
                    401
                );
            }
        );


        // ====================================
        // REVOCATION
        // ====================================

        await t.test(
            "24 - Passkey revocation succeeds",
            async () => {

                const result =
                    await removeExpertPasskey({
                        ...context,

                        passkeyId:
                            registeredPasskey.passkeyId,

                        password
                    });

                assert.equal(
                    result.revoked,
                    true
                );

                assert.equal(
                    result.currentSessionRevoked,
                    false
                );

                const credential =
                    await getCredential();

                assert.ok(
                    credential.revoked_at
                );
            }
        );

        await t.test(
            "25 - Associated passkey session automatically revoked",
            async () => {

                const session =
                    await findAuthenticatedExpertSession(
                        expert.expertId,
                        passkeyAuth.sessionId
                    );

                assert.equal(session, null);
            }
        );

        await t.test(
            "26 - Revoked passkey refresh token rejected",
            async () => {

                await expectError(
                    () =>
                        refreshExpertSession(
                            refreshedAuth.refreshToken
                        ),
                    401
                );
            }
        );

        await t.test(
            "27 - Unrelated password session remains active",
            async () => {

                const session =
                    await findAuthenticatedExpertSession(
                        expert.expertId,
                        passwordAuth.sessionId
                    );

                assert.ok(session);
            }
        );

        await t.test(
            "28 - Revoked passkey cannot authenticate",
            async () => {

                const next =
                    await authenticationOptions();

                const response =
                    authenticator.authenticate(
                        next,
                        {
                            origin: config.origin
                        }
                    );

                await expectError(
                    () =>
                        verifyExpertPasskeyAuthentication({
                            response
                        }),
                    401
                );
            }
        );

        await t.test(
            "29 - Revoked passkey excluded from active listing",
            async () => {

                const passkeys =
                    await getExpertPasskeys(context);

                assert.equal(passkeys.length, 0);
            }
        );


        // ====================================
        // SECURITY AUDIT
        // ====================================

        await t.test(
            "30 - Passkey security events persisted",
            async () => {

                const { rows } = await pool.query(
                    `
                    SELECT event_type
                    FROM booking_expert_security_events
                    WHERE expert_id = $1
                    `,
                    [expert.expertId]
                );

                const events = new Set(
                    rows.map(row => row.event_type)
                );

                for (const expected of [
                    "passkey_registered",
                    "passkey_login_success",
                    "passkey_renamed",
                    "passkey_revoked"
                ]) {
                    assert.ok(
                        events.has(expected),
                        `Missing event: ${expected}`
                    );
                }
            }
        );
// ============================================
// ADVERSARIAL SECURITY FIXTURE
// ============================================

const securityAuthenticator =
    createVirtualAuthenticator();

const securityOptions =
    await registrationOptions();

const securityPasskey =
    await verifyExpertPasskeyRegistration({
        ...context,

        response: securityAuthenticator.register(
            securityOptions,
            { origin: config.origin }
        ),

        deviceName: "Security Test Device"
    });


// ============================================
// INVALID REGISTRATION RESPONSES
// ============================================

const invalidRegistrationCases = [
    {
        name: "Incorrect registration origin",
        overrides: {
            origin: "https://invalid.example"
        }
    },
    {
        name: "Incorrect registration RP ID",
        overrides: {
            rpID: "invalid.example"
        }
    },
    {
        name: "Registration without user verification",
        overrides: {
            userVerified: false
        }
    },
    {
        name: "Registration without user presence",
        overrides: {
            userPresent: false
        }
    },
    {
        name: "Cross-origin registration",
        overrides: {
            crossOrigin: true
        }
    },
    {
        name: "Incorrect registration challenge",
        overrides: {
            challenge: crypto.randomBytes(32)
                .toString("base64url")
        }
    }
];

for (
    const [index, item]
    of invalidRegistrationCases.entries()
) {
    await t.test(
        `${31 + index} - ${item.name} rejected`,
        async () => {

            const candidate =
                createVirtualAuthenticator();

            const options =
                await registrationOptions();

            const response =
                candidate.register(options, {
                    origin: config.origin,
                    ...item.overrides
                });

            await expectError(
                () =>
                    verifyExpertPasskeyRegistration({
                        ...context,
                        response
                    }),
                400
            );

            const { rowCount } =
                await pool.query(
                    `
                    SELECT passkey_id
                    FROM booking_expert_passkeys
                    WHERE credential_id = $1
                    `,
                    [candidate.credentialId]
                );

            assert.equal(rowCount, 0);
        }
    );
}


await t.test(
    "37 - Duplicate credential registration rejected",
    async () => {

        const options =
            await registrationOptions();

        const response =
            securityAuthenticator.register(
                options,
                { origin: config.origin }
            );

        await expectError(
            () =>
                verifyExpertPasskeyRegistration({
                    ...context,
                    response
                }),
            400
        );
    }
);


// ============================================
// INVALID AUTHENTICATION RESPONSES
// ============================================

const invalidAuthenticationCases = [
    {
        name: "Invalid authentication signature",
        overrides: {
            invalidSignature: true
        }
    },
    {
        name: "Incorrect authentication origin",
        overrides: {
            origin: "https://invalid.example"
        }
    },
    {
        name: "Incorrect authentication RP ID",
        overrides: {
            rpID: "invalid.example"
        }
    },
    {
        name: "Authentication without user verification",
        overrides: {
            userVerified: false
        }
    },
    {
        name: "Authentication without user presence",
        overrides: {
            userPresent: false
        }
    },
    {
        name: "Cross-origin authentication",
        overrides: {
            crossOrigin: true
        }
    },
    {
        name: "Incorrect authentication challenge",
        overrides: {
            challenge: crypto.randomBytes(32)
                .toString("base64url")
        }
    },
    {
        name: "Incorrect user handle",
        overrides: {
            userHandle: crypto.randomBytes(16)
                .toString("base64url")
        }
    }
];

for (
    const [index, item]
    of invalidAuthenticationCases.entries()
) {
    await t.test(
        `${38 + index} - ${item.name} rejected`,
        async () => {

            const options =
                await authenticationOptions();

            const response =
                securityAuthenticator.authenticate(
                    options,
                    {
                        origin: config.origin,
                        ...item.overrides
                    }
                );

            const before =
                await pool.query(
                    `
                    SELECT COUNT(*)::INTEGER AS count
                    FROM booking_expert_auth_sessions
                    WHERE expert_id = $1
                    `,
                    [expert.expertId]
                );

            await expectError(
                () =>
                    verifyExpertPasskeyAuthentication({
                        response
                    }),
                401
            );

            const after =
                await pool.query(
                    `
                    SELECT COUNT(*)::INTEGER AS count
                    FROM booking_expert_auth_sessions
                    WHERE expert_id = $1
                    `,
                    [expert.expertId]
                );

            assert.equal(
                after.rows[0].count,
                before.rows[0].count
            );
        }
    );
}


// ============================================
// AUTHENTICATOR COUNTER VALIDATION
// ============================================

await t.test(
    "46 - Authenticator counter rollback rejected",
    async () => {

        const validOptions =
            await authenticationOptions();

        const validResponse =
            securityAuthenticator.authenticate(
                validOptions,
                {
                    origin: config.origin,
                    counter: 100
                }
            );

        await verifyExpertPasskeyAuthentication({
            response: validResponse
        });

        const invalidOptions =
            await authenticationOptions();

        const invalidResponse =
            securityAuthenticator.authenticate(
                invalidOptions,
                {
                    origin: config.origin,
                    counter: 99
                }
            );

        await expectError(
            () =>
                verifyExpertPasskeyAuthentication({
                    response: invalidResponse
                }),
            401
        );

        const { rows } = await pool.query(
            `
            SELECT counter
            FROM booking_expert_passkeys
            WHERE passkey_id = $1
            `,
            [securityPasskey.passkeyId]
        );

        assert.equal(
            Number(rows[0].counter),
            100
        );
    }
);

// ============================================
// CHALLENGE EXPIRY HELPER
// ============================================

const expireChallenge = async (
    challenge,
    challengeType
) => {

    const { rowCount } = await pool.query(
        `
        UPDATE booking_expert_auth_challenges
        SET
            created_at =
                clock_timestamp() - INTERVAL '10 minutes',

            expires_at =
                clock_timestamp() - INTERVAL '5 minutes'

        WHERE challenge_hash = $1
          AND challenge_type = $2
          AND expert_id = $3
        `,
        [
            hashExpertWebAuthnChallenge(challenge),
            challengeType,
            expert.expertId
        ]
    );

    assert.equal(rowCount, 1);
};


// ============================================
// EXPIRY AND OWNERSHIP
// ============================================

await t.test(
    "47 - Expired registration challenge rejected",
    async () => {

        const options =
            await registrationOptions();

        await expireChallenge(
            options.challenge,
            "passkey_registration"
        );

        const candidate =
            createVirtualAuthenticator();

        await expectError(
            () =>
                verifyExpertPasskeyRegistration({
                    ...context,

                    response: candidate.register(
                        options,
                        { origin: config.origin }
                    )
                }),
            400
        );
    }
);


await t.test(
    "48 - Expired authentication challenge rejected",
    async () => {

        const options =
            await authenticationOptions();

        await expireChallenge(
            options.challenge,
            "passkey_authentication"
        );

        await expectError(
            () =>
                verifyExpertPasskeyAuthentication({
                    response:
                        securityAuthenticator.authenticate(
                            options,
                            { origin: config.origin }
                        )
                }),
            401
        );
    }
);


await t.test(
    "49 - Cross-expert registration challenge rejected",
    async () => {

        const options =
            await registrationOptions();

        const candidate =
            createVirtualAuthenticator();

        await expectError(
            () =>
                verifyExpertPasskeyRegistration({
                    ...otherContext,

                    response: candidate.register(
                        options,
                        { origin: config.origin }
                    )
                }),
            400
        );
    }
);


await t.test(
    "50 - Registration challenge bound to initiating session",
    async () => {

        const options =
            await registrationOptions();

        const secondSession =
            await loginExpert({
                username: expert.username,
                password
            });

        const candidate =
            createVirtualAuthenticator();

        await expectError(
            () =>
                verifyExpertPasskeyRegistration({
                    expertId: expert.expertId,

                    sessionId:
                        secondSession.sessionId,

                    response: candidate.register(
                        options,
                        { origin: config.origin }
                    )
                }),
            400
        );
    }
);


await t.test(
    "51 - Cross-expert authentication challenge rejected",
    async () => {

        const options =
            await generateExpertPasskeyAuthentication({
                username: otherExpert.username
            });

        await expectError(
            () =>
                verifyExpertPasskeyAuthentication({
                    response:
                        securityAuthenticator.authenticate(
                            options,
                            { origin: config.origin }
                        )
                }),
            401
        );
    }
);


await t.test(
    "52 - Unknown username receives generic authentication options",
    async () => {

        const options =
            await generateExpertPasskeyAuthentication({
                username: `unknown_${runId}`
            });

        try {

            assert.equal(
                options.challenge.length,
                43
            );

            assert.equal(
                options.userVerification,
                "required"
            );

            assert.ok(
                options.allowCredentials.length > 0
            );

            assert.ok(
                !options.allowCredentials.some(
                    item =>
                        item.id ===
                        securityAuthenticator.credentialId
                )
            );

        } finally {

            // Unknown-user challenges have no expert FK.
            // Clean up only this test's challenge.

            await pool.query(
                `
                DELETE FROM booking_expert_auth_challenges
                WHERE challenge_hash = $1
                  AND expert_id IS NULL
                  AND challenge_type =
                      'passkey_authentication'
                `,
                [
                    hashExpertWebAuthnChallenge(
                        options.challenge
                    )
                ]
            );
        }
    }
);


// ============================================
// CONCURRENT VERIFICATION
// ============================================

await t.test(
    "53 - Concurrent registration permits one success",
    async () => {

        const candidate =
            createVirtualAuthenticator();

        const options =
            await registrationOptions();

        const response =
            candidate.register(
                options,
                { origin: config.origin }
            );

        const results =
            await Promise.allSettled(
                Array.from(
                    { length: 2 },
                    () =>
                        verifyExpertPasskeyRegistration({
                            ...context,
                            response
                        })
                )
            );

        assert.equal(
            results.filter(
                item => item.status === "fulfilled"
            ).length,
            1
        );

        const rejected = results.find(
            item => item.status === "rejected"
        );

        assert.equal(
            rejected.reason.statusCode,
            400
        );
    }
);


await t.test(
    "54 - Concurrent authentication permits one success",
    async () => {

        const options =
            await authenticationOptions();

        const response =
            securityAuthenticator.authenticate(
                options,
                {
                    origin: config.origin,
                    counter: 200
                }
            );

        const results =
            await Promise.allSettled(
                Array.from(
                    { length: 2 },
                    () =>
                        verifyExpertPasskeyAuthentication({
                            response
                        })
                )
            );

        assert.equal(
            results.filter(
                item => item.status === "fulfilled"
            ).length,
            1
        );

        const rejected = results.find(
            item => item.status === "rejected"
        );

        assert.equal(
            rejected.reason.statusCode,
            401
        );
    }
);


await t.test(
    "55 - Concurrent duplicate counter rejected",
    async () => {

        const first =
            await authenticationOptions();

        const second =
            await authenticationOptions();

        const responses = [
            securityAuthenticator.authenticate(
                first,
                {
                    origin: config.origin,
                    counter: 201
                }
            ),

            securityAuthenticator.authenticate(
                second,
                {
                    origin: config.origin,
                    counter: 201
                }
            )
        ];

        const results =
            await Promise.allSettled(
                responses.map(response =>
                    verifyExpertPasskeyAuthentication({
                        response
                    })
                )
            );

        assert.equal(
            results.filter(
                item => item.status === "fulfilled"
            ).length,
            1
        );

        assert.equal(
            results.find(
                item => item.status === "rejected"
            ).reason.statusCode,
            401
        );
    }
);

// ============================================
// PASSWORD RECOVERY SECURITY
// ============================================

const {
    requestExpertPasswordReset,
    resetExpertPassword
} = await import(
    "../../src/services/booking/expertPassword.service.js"
);

let recoveryToken;

const recoveredPassword =
    "RecoveredSynthetic2026!";


await t.test(
    "56 - Password reset request does not revoke credentials",
    async () => {

        await requestExpertPasswordReset(
            {
                username: expert.username
            },
            {
                sendReset: async ({ resetToken }) => {

                    recoveryToken = resetToken;

                    return {
                        success: true,
                        messageId: "synthetic-reset"
                    };
                }
            }
        );

        assert.ok(recoveryToken);

        const passkeys =
            await getExpertPasskeys(context);

        assert.ok(passkeys.length > 0);
    }
);


await t.test(
    "57 - Invalid password recovery token preserves credentials",
    async () => {

        await expectError(
            () =>
                resetExpertPassword({
                    token: crypto.randomBytes(32)
                        .toString("base64url"),

                    newPassword: recoveredPassword
                }),
            400
        );

        const passkeys =
            await getExpertPasskeys(context);

        assert.ok(passkeys.length > 0);
    }
);


await t.test(
    "58 - Successful password recovery revokes every passkey",
    async () => {

        await resetExpertPassword({
            token: recoveryToken,

            newPassword: recoveredPassword
        });

        const { rows } = await pool.query(
            `
            SELECT COUNT(*)::INTEGER AS count
            FROM booking_expert_passkeys
            WHERE expert_id = $1
              AND revoked_at IS NULL
            `,
            [expert.expertId]
        );

        assert.equal(rows[0].count, 0);
    }
);


await t.test(
    "59 - Password recovery revokes all expert sessions",
    async () => {

        const { rows } = await pool.query(
            `
            SELECT COUNT(*)::INTEGER AS count
            FROM booking_expert_auth_sessions
            WHERE expert_id = $1
              AND revoked_at IS NULL
            `,
            [expert.expertId]
        );

        assert.equal(rows[0].count, 0);
    }
);


await t.test(
    "60 - Password recovery revokes refresh token history",
    async () => {

        const { rows } = await pool.query(
            `
            SELECT COUNT(*)::INTEGER AS count
            FROM booking_expert_refresh_tokens AS token

            JOIN booking_expert_auth_sessions AS session
              ON session.session_id = token.session_id

            WHERE session.expert_id = $1
              AND token.revoked_at IS NULL
            `,
            [expert.expertId]
        );

        assert.equal(rows[0].count, 0);
    }
);


await t.test(
    "61 - Password recovery invalidates pending passkey challenges",
    async () => {

        const { rows } = await pool.query(
            `
            SELECT COUNT(*)::INTEGER AS count
            FROM booking_expert_auth_challenges
            WHERE expert_id = $1

              AND challenge_type IN (
                  'passkey_registration',
                  'passkey_authentication'
              )

              AND consumed_at IS NULL
            `,
            [expert.expertId]
        );

        assert.equal(rows[0].count, 0);
    }
);


await t.test(
    "62 - Previously registered passkey cannot authenticate after recovery",
    async () => {

        const options =
            await authenticationOptions();

        const response =
            securityAuthenticator.authenticate(
                options,
                { origin: config.origin }
            );

        await expectError(
            () =>
                verifyExpertPasskeyAuthentication({
                    response
                }),
            401
        );
    }
);


await t.test(
    "63 - Recovered expert can log in and register a new passkey",
    async () => {

        const auth =
            await loginExpert({
                username: expert.username,

                password: recoveredPassword
            });

        const recoveredContext = {
            expertId: expert.expertId,
            sessionId: auth.sessionId
        };

        const candidate =
            createVirtualAuthenticator();

        const options =
            await generateExpertPasskeyRegistration({
                ...recoveredContext,

                password: recoveredPassword
            });

        const result =
            await verifyExpertPasskeyRegistration({
                ...recoveredContext,

                response: candidate.register(
                    options,
                    { origin: config.origin }
                ),

                deviceName: "Recovered Device"
            });

        assert.ok(result.passkeyId);
    }
);


await t.test(
    "64 - Password recovery does not revoke another expert's session",
    async () => {

        const session =
            await findAuthenticatedExpertSession(
                otherExpert.expertId,
                otherAuth.sessionId
            );

        assert.ok(session);
    }
);
// ============================================
// M4.E4 — HTTP INTEGRATION INFRASTRUCTURE
// ============================================

const { default: express } =
    await import("express");

const { default: cookieParser } =
    await import("cookie-parser");

const { default: expertAuthRoutes } =
    await import(
        "../../src/routes/booking/expertAuth.routes.js"
    );

const httpApp = express();

httpApp.use(express.json());
httpApp.use(cookieParser());

httpApp.use(
    "/api/booking/expert/auth",
    expertAuthRoutes
);

httpApp.use((error, req, res, next) => {

    res.status(error.statusCode || 500).json({
        success: false,
        message: error.message
    });
});

const httpServer = await new Promise(
    (resolve, reject) => {

        const server = httpApp.listen(
            0,
            "127.0.0.1",
            () => resolve(server)
        );

        server.once("error", reject);
    }
);

t.after(async () => {

    httpServer.closeAllConnections();

    await new Promise((resolve, reject) => {

        httpServer.close(error => {

            if (error) return reject(error);

            resolve();
        });
    });
});

const httpBaseUrl =
    `http://127.0.0.1:${httpServer.address().port}` +
    "/api/booking/expert/auth";

const httpRequest = async (
    path,
    {
        method = "GET",
        body,
        accessToken,
        cookie,
        origin = config.origin
    } = {}
) => {

    const headers = {
        "Content-Type": "application/json"
    };

    if (origin !== null) {
        headers.Origin = origin;
    }

    if (accessToken) {
        headers.Authorization =
            `Bearer ${accessToken}`;
    }

    if (cookie) {
        headers.Cookie = cookie;
    }

    const response = await fetch(
        `${httpBaseUrl}${path}`,
        {
            method,
            headers,

            ...(body !== undefined
                ? { body: JSON.stringify(body) }
                : {}),

            signal: AbortSignal.timeout(20000)
        }
    );

    return {
        status: response.status,
        body: await response.json(),
        headers: response.headers,
        setCookie:
            response.headers.get("set-cookie")
    };
};

const httpAuthenticator =
    createVirtualAuthenticator();

let httpRegistrationOptions;
let httpRegisteredPasskey;
let httpAuthenticationOptions;
let httpPasskeyAuth;
let httpRefreshCookie;

// ============================================
// HTTP REGISTRATION AND AUTHENTICATION
// ============================================

await t.test(
    "65 - HTTP registration options require expert authentication",
    async () => {

        const unauthorized = await httpRequest(
            "/passkeys/register/options",
            {
                method: "POST",
                body: { password }
            }
        );

        assert.equal(unauthorized.status, 401);

        const authorized = await httpRequest(
            "/passkeys/register/options",
            {
                method: "POST",

                accessToken:
                    otherAuth.accessToken,

                body: { password }
            }
        );

        assert.equal(authorized.status, 200);
        assert.equal(authorized.body.success, true);

        assert.equal(
            authorized.headers.get("cache-control"),
            "no-store"
        );

        assert.equal(
            authorized.headers.get("referrer-policy"),
            "no-referrer"
        );

        httpRegistrationOptions =
            authorized.body.data;

        assert.equal(
            httpRegistrationOptions.challenge.length,
            43
        );
    }
);


await t.test(
    "66 - HTTP cryptographic registration succeeds",
    async () => {

        const response = await httpRequest(
            "/passkeys/register/verify",
            {
                method: "POST",

                accessToken:
                    otherAuth.accessToken,

                body: {

                    response:
                        httpAuthenticator.register(
                            httpRegistrationOptions,
                            { origin: config.origin }
                        ),

                    deviceName: "HTTP Test Device"
                }
            }
        );

        assert.equal(response.status, 201);
        assert.equal(response.body.success, true);

        httpRegisteredPasskey =
            response.body.data;

        assert.ok(
            httpRegisteredPasskey.passkeyId
        );

        assert.equal(
            httpRegisteredPasskey.deviceName,
            "HTTP Test Device"
        );
    }
);


await t.test(
    "67 - Public HTTP authentication options available",
    async () => {

        const response = await httpRequest(
            "/passkeys/authenticate/options",
            {
                method: "POST",

                body: {
                    username: otherExpert.username
                }
            }
        );

        assert.equal(response.status, 200);

        httpAuthenticationOptions =
            response.body.data;

        assert.equal(
            httpAuthenticationOptions.userVerification,
            "required"
        );

        assert.ok(
            httpAuthenticationOptions
                .allowCredentials.some(
                    item =>
                        item.id ===
                        httpAuthenticator.credentialId
                )
        );
    }
);


await t.test(
    "68 - HTTP passkey login issues JWT and refresh cookie",
    async () => {

        const response = await httpRequest(
            "/passkeys/authenticate/verify",
            {
                method: "POST",

                body: {

                    response:
                        httpAuthenticator.authenticate(
                            httpAuthenticationOptions,
                            { origin: config.origin }
                        ),

                    deviceName: "HTTP Authenticator"
                }
            }
        );

        assert.equal(response.status, 200);
        assert.equal(response.body.success, true);

        httpPasskeyAuth = response.body.data;

        assert.ok(httpPasskeyAuth.accessToken);
        assert.ok(httpPasskeyAuth.sessionId);

        assert.ok(response.setCookie);

        assert.match(
            response.setCookie,
            /unwind_expert_refresh=/
        );

        assert.match(
            response.setCookie,
            /HttpOnly/i
        );

        assert.match(
            response.setCookie,
            /Path=\/api\/booking\/expert\/auth/i
        );

        httpRefreshCookie =
            response.setCookie.split(";")[0];

        const claims = verifyExpertAccessToken(
            httpPasskeyAuth.accessToken
        );

        assert.equal(
            claims.sub,
            otherExpert.expertId
        );

        assert.equal(
            claims.sid,
            httpPasskeyAuth.sessionId
        );
    }
);


await t.test(
    "69 - Refresh token excluded from JSON and cookie rotation works",
    async () => {

        assert.equal(
            httpPasskeyAuth.refreshToken,
            undefined
        );

        const previousCookie =
            httpRefreshCookie;

        const response = await httpRequest(
            "/refresh",
            {
                method: "POST",
                cookie: previousCookie
            }
        );

        assert.equal(response.status, 200);

        assert.equal(
            response.body.data.refreshToken,
            undefined
        );

        assert.equal(
            response.body.data.sessionId,
            httpPasskeyAuth.sessionId
        );

        assert.ok(response.setCookie);

        httpRefreshCookie =
            response.setCookie.split(";")[0];

        assert.notEqual(
            httpRefreshCookie,
            previousCookie
        );

        httpPasskeyAuth =
            response.body.data;
    }
);

// ============================================
// HTTP SECURITY
// ============================================

await t.test(
    "70 - Missing and incorrect request origins rejected",
    async () => {

        for (const origin of [
            null,
            "https://invalid.example"
        ]) {

            const response = await httpRequest(
                "/passkeys/authenticate/options",
                {
                    method: "POST",
                    origin,

                    body: {
                        username:
                            otherExpert.username
                    }
                }
            );

            assert.equal(response.status, 403);
        }
    }
);


await t.test(
    "71 - Malformed WebAuthn payloads rejected",
    async () => {

        const invalidPayloads = [
            {},
            { response: null },
            { response: {} },
            { response: "invalid" }
        ];

        for (const body of invalidPayloads) {

            const response = await httpRequest(
                "/passkeys/authenticate/verify",
                {
                    method: "POST",
                    body
                }
            );

            assert.equal(response.status, 400);
        }

        const unexpectedField = await httpRequest(
            "/passkeys/register/options",
            {
                method: "POST",

                accessToken:
                    otherAuth.accessToken,

                body: {
                    password,
                    unexpectedField: true
                }
            }
        );

        assert.equal(
            unexpectedField.status,
            400
        );
    }
);


await t.test(
    "72 - Current passkey revocation clears cookie and invalidates session",
    async () => {

        const response = await httpRequest(
            `/passkeys/${httpRegisteredPasskey.passkeyId}`,
            {
                method: "DELETE",

                accessToken:
                    httpPasskeyAuth.accessToken,

                cookie: httpRefreshCookie,

                body: { password }
            }
        );

        assert.equal(response.status, 200);

        assert.equal(
            response.body.data.revoked,
            true
        );

        assert.equal(
            response.body.data.currentSessionRevoked,
            true
        );

        assert.ok(response.setCookie);

        assert.match(
            response.setCookie,
            /unwind_expert_refresh=;/
        );

        assert.match(
            response.setCookie,
            /Expires=Thu, 01 Jan 1970/i
        );

        const protectedResponse =
            await httpRequest("/me", {
                accessToken:
                    httpPasskeyAuth.accessToken
            });

        assert.equal(
            protectedResponse.status,
            401
        );

        const refreshResponse =
            await httpRequest("/refresh", {
                method: "POST",
                cookie: httpRefreshCookie
            });

        assert.equal(
            refreshResponse.status,
            401
        );

        const passwordSession =
            await httpRequest("/me", {
                accessToken:
                    otherAuth.accessToken
            });

        assert.equal(
            passwordSession.status,
            200
        );
    }
);

// ============================================
// ACCOUNT SECURITY TRANSITION FIXTURE
// ============================================

const transitionAuthenticator =
    createVirtualAuthenticator();

const transitionOptions =
    await generateExpertPasskeyRegistration({
        ...otherContext,
        password
    });

const transitionPasskey =
    await verifyExpertPasskeyRegistration({
        ...otherContext,

        response:
            transitionAuthenticator.register(
                transitionOptions,
                { origin: config.origin }
            ),

        deviceName: "Account Transition Device"
    });


// ============================================
// SUSPENSION AND REACTIVATION
// ============================================

await t.test(
    "73 - Suspension and reactivation invalidate pending challenges",
    async () => {

        const pendingRegistration =
            await generateExpertPasskeyRegistration({
                ...otherContext,
                password
            });

        const pendingAuthentication =
            await generateExpertPasskeyAuthentication({
                username: otherExpert.username
            });

        const pendingAssertion =
            transitionAuthenticator.authenticate(
                pendingAuthentication,
                { origin: config.origin }
            );

        const activeSessionOptions =
            await generateExpertPasskeyAuthentication({
                username: otherExpert.username
            });

        const activePasskeySession =
            await verifyExpertPasskeyAuthentication({
                response:
                    transitionAuthenticator.authenticate(
                        activeSessionOptions,
                        { origin: config.origin }
                    )
            });

        try {

            await pool.query(
                `
                UPDATE users
                SET account_status = 'suspended'
                WHERE user_id = $1
                `,
                [otherExpert.userId]
            );

            const session =
                await findAuthenticatedExpertSession(
                    otherExpert.expertId,
                    activePasskeySession.sessionId
                );

            assert.equal(session, null);

            const { rows } = await pool.query(
                `
                SELECT consumed_at
                FROM booking_expert_auth_challenges
                WHERE expert_id = $1
                  AND challenge_hash = ANY($2::text[])
                `,
                [
                    otherExpert.expertId,
                    [
                        hashExpertWebAuthnChallenge(
                            pendingRegistration.challenge
                        ),

                        hashExpertWebAuthnChallenge(
                            pendingAuthentication.challenge
                        )
                    ]
                ]
            );

            assert.equal(rows.length, 2);

            assert.ok(
                rows.every(
                    row => row.consumed_at !== null
                )
            );

        } finally {

            await pool.query(
                `
                UPDATE users
                SET account_status = 'active'
                WHERE user_id = $1
                `,
                [otherExpert.userId]
            );
        }

        const reactivated =
            await loginExpert({
                username: otherExpert.username,
                password
            });

        const candidate =
            createVirtualAuthenticator();

        await expectError(
            () =>
                verifyExpertPasskeyRegistration({
                    expertId: otherExpert.expertId,

                    sessionId:
                        reactivated.sessionId,

                    response:
                        candidate.register(
                            pendingRegistration,
                            { origin: config.origin }
                        )
                }),
            400
        );

        await expectError(
            () =>
                verifyExpertPasskeyAuthentication({
                    response: pendingAssertion
                }),
            401
        );

        // Existing trusted credentials remain usable
        // after legitimate account reactivation.

        const freshOptions =
            await generateExpertPasskeyAuthentication({
                username: otherExpert.username
            });

        const freshAuth =
            await verifyExpertPasskeyAuthentication({
                response:
                    transitionAuthenticator.authenticate(
                        freshOptions,
                        { origin: config.origin }
                    )
            });

        assert.ok(freshAuth.accessToken);

        assert.equal(
            freshAuth.expert.expertId,
            otherExpert.expertId
        );
    }
);


// ============================================
// EMAIL IDENTITY INVALIDATION
// ============================================

await t.test(
    "74 - Email identity change invalidates previous passkey credentials",
    async () => {

        const options =
            await generateExpertPasskeyAuthentication({
                username: otherExpert.username
            });

        const assertion =
            transitionAuthenticator.authenticate(
                options,
                { origin: config.origin }
            );

        const { rows: before } =
            await pool.query(
                `
                SELECT email_identity_version
                FROM users
                WHERE user_id = $1
                `,
                [otherExpert.userId]
            );

        await pool.query(
            `
            UPDATE users
            SET email = $2
            WHERE user_id = $1
            `,
            [
                otherExpert.userId,
                `changed_${runId}@example.invalid`
            ]
        );

        const { rows: after } =
            await pool.query(
                `
                SELECT
                    email_identity_version,
                    email_verified
                FROM users
                WHERE user_id = $1
                `,
                [otherExpert.userId]
            );

        assert.equal(
            BigInt(after[0].email_identity_version),

            BigInt(before[0].email_identity_version) + 1n
        );

        assert.equal(
            after[0].email_verified,
            false
        );

        // Simulate verification of the new email.
        // This must not automatically rebind expert identity.

        await pool.query(
            `
            UPDATE users
            SET email_verified = TRUE
            WHERE user_id = $1
            `,
            [otherExpert.userId]
        );

        await expectError(
            () =>
                verifyExpertPasskeyAuthentication({
                    response: assertion
                }),
            401
        );

        const freshOptions =
            await generateExpertPasskeyAuthentication({
                username: otherExpert.username
            });

        try {

            assert.ok(
                !freshOptions.allowCredentials.some(
                    item =>
                        item.id ===
                        transitionAuthenticator.credentialId
                )
            );

            await expectError(
                () =>
                    verifyExpertPasskeyAuthentication({
                        response:
                            transitionAuthenticator.authenticate(
                                freshOptions,
                                { origin: config.origin }
                            )
                    }),
                401
            );

        } finally {

            // Remove any anonymous challenge generated
            // specifically for this test.

            await pool.query(
                `
                DELETE FROM booking_expert_auth_challenges
                WHERE challenge_hash = $1
                  AND expert_id IS NULL
                  AND challenge_type =
                      'passkey_authentication'
                `,
                [
                    hashExpertWebAuthnChallenge(
                        freshOptions.challenge
                    )
                ]
            );
        }

        const { rows: sessions } =
            await pool.query(
                `
                SELECT COUNT(*)::INTEGER AS count
                FROM booking_expert_auth_sessions
                WHERE expert_id = $1
                  AND revoked_at IS NULL
                `,
                [otherExpert.expertId]
            );

        assert.equal(sessions[0].count, 0);
    }
);


// ============================================
// DATABASE SECURITY CONSTRAINTS
// ============================================

await t.test(
    "75 - Database rejects invalid credential ownership and counters",
    async () => {

        const expectDatabaseError = (
            callback,
            expectedCode,
            expectedConstraint
        ) => assert.rejects(
            callback,
            error =>
                error.code === expectedCode &&
                error.constraint === expectedConstraint
        );

        const { rows } = await pool.query(
            `
            SELECT session_id
            FROM booking_expert_auth_sessions
            WHERE expert_id = $1
              AND authentication_method = 'password'
            LIMIT 1
            `,
            [expert.expertId]
        );

        assert.ok(rows[0]);

        const targetSessionId =
            rows[0].session_id;

        // Cross-expert credential ownership.

        await expectDatabaseError(
            () =>
                pool.query(
                    `
                    UPDATE booking_expert_auth_sessions
                    SET
                        authentication_method = 'passkey',
                        passkey_id = $2
                    WHERE session_id = $1
                      AND expert_id = $3
                    `,
                    [
                        targetSessionId,
                        transitionPasskey.passkeyId,
                        expert.expertId
                    ]
                ),
            "23503",
            "fk_session_passkey_ownership"
        );

        // Passkey-authenticated session without credential.

        await expectDatabaseError(
            () =>
                pool.query(
                    `
                    UPDATE booking_expert_auth_sessions
                    SET
                        authentication_method = 'passkey',
                        passkey_id = NULL
                    WHERE session_id = $1
                      AND expert_id = $2
                    `,
                    [
                        targetSessionId,
                        expert.expertId
                    ]
                ),
            "23514",
            "chk_session_authentication_credential"
        );

        // Authenticator counter exceeds uint32 range.

        await expectDatabaseError(
            () =>
                pool.query(
                    `
                    UPDATE booking_expert_passkeys
                    SET counter = 4294967296
                    WHERE passkey_id = $1
                      AND expert_id = $2
                    `,
                    [
                        transitionPasskey.passkeyId,
                        otherExpert.expertId
                    ]
                ),
            "23514",
            "chk_passkey_counter_range"
        );

        // Invalid credential email identity version.

        await expectDatabaseError(
            () =>
                pool.query(
                    `
                    UPDATE booking_expert_passkeys
                    SET email_identity_version = 0
                    WHERE passkey_id = $1
                      AND expert_id = $2
                    `,
                    [
                        transitionPasskey.passkeyId,
                        otherExpert.expertId
                    ]
                ),
            "23514",
            "chk_passkey_email_identity_version"
        );
    }
);
        console.log(
            "[COMPLETE] M4 passkey lifecycle testing finished"
        );
    }
);