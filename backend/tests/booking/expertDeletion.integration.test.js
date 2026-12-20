import assert from "node:assert/strict";
import test from "node:test";
import crypto from "node:crypto";
import dotenv from "dotenv";

import {
    createVirtualAuthenticator
} from "../helpers/virtualAuthenticator.js";

dotenv.config({
    path: ".env.test",
    override: true
});

test("R2 Expert Permanent Exit Integration", {
    skip: process.env.BOOKING_INTEGRATION_TESTS !== "true",
    timeout: 1800000
}, async (t) => {

    // ============================================
    // DATABASE SAFETY
    // ============================================

    assert.equal(process.env.NODE_ENV, "test");

    const expectedHost = process.env.TEST_DATABASE_HOST;

    assert.ok(expectedHost);

    assert.equal(
        new URL(process.env.DATABASE_URL).hostname,
        expectedHost
    );

    assert.equal(
        process.env.BOOKING_TEST_DB_HOST,
        expectedHost
    );

    const { default: pool } = await import(
        "../../src/config/database.js"
    );

    t.after(async () => {
        await pool.end();
    });

    const {
        assertM5TestEnvironment,
        createActiveExpertFixture
    } = await import("../helpers/m5ExpertFixture.js");

    assertM5TestEnvironment();

    const { createPasswordHash } = await import(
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
        generateExpertPasskeyAuthentication
    } = await import(
        "../../src/services/booking/expertPasskeyAuthentication.service.js"
    );

    const {
        getExpertDeletionEligibility,
        startExpertDeletion,
        cancelExpertDeletion,
        generateExpertDeletionVerification,
        verifyAndCompleteExpertDeletion
    } = await import(
        "../../src/services/booking/expertDeletion.service.js"
    );

    const {
        getExpertMembershipStatus,
        reactivateExpertMembership
    } = await import(
        "../../src/services/booking/expertLifecycle.service.js"
    );

    const {
        getExpertWebAuthnConfig,
        hashExpertWebAuthnChallenge
    } = await import(
        "../../src/utils/booking/expertWebAuthn.js"
    );

    const {
        findAuthenticatedExpertSession
    } = await import(
        "../../src/models/booking/expertSession.model.js"
    );

    const config = getExpertWebAuthnConfig();

    const password = "SyntheticDeletion2026!";

    const passwordHash = await createPasswordHash(password);

    const runId = crypto.randomBytes(5).toString("hex");

    // ============================================
    // SYNTHETIC FIXTURES
    // ============================================

    const createExpert = async label => {

        const username = `r2_exit_${label}_${runId}`;

        const { rows } = await pool.query(`
            INSERT INTO users (
                email,
                username,
                password_hash,
                role,
                account_status,
                email_verified
            )
            VALUES ($1, $2, $3, 'user', 'active', TRUE)
            RETURNING user_id
        `, [
            `${username}@example.invalid`,
            username,
            passwordHash
        ]);

        return createActiveExpertFixture({
            userId: rows[0].user_id,
            username,
            passwordHash,
            displayName: `Synthetic Exit ${label}`
        });
    };

    const expert = await createExpert("primary");
    const otherExpert = await createExpert("other");

    const login = account => loginExpert({
        username: account.username,
        password
    });

    const auth = await login(expert);
    const secondAuth = await login(expert);
    const otherAuth = await login(otherExpert);

    const context = {
        expertId: expert.expertId,
        sessionId: auth.sessionId
    };

    const secondContext = {
        expertId: expert.expertId,
        sessionId: secondAuth.sessionId
    };

    const otherContext = {
        expertId: otherExpert.expertId,
        sessionId: otherAuth.sessionId
    };

    const authenticator = createVirtualAuthenticator();

    const expectError = (callback, statusCode) =>
        assert.rejects(
            callback,
            error => error.statusCode === statusCode
        );

    const getExpert = async () => {

        const { rows } = await pool.query(`
            SELECT *
            FROM booking_experts
            WHERE expert_id = $1
        `, [expert.expertId]);

        return rows[0];
    };

    const getRegularAccount = async () => {

        const { rows } = await pool.query(`
            SELECT
                user_id,
                role,
                account_status,
                email_verified,
                password_hash,
                email_identity_version
            FROM users
            WHERE user_id = $1
        `, [expert.userId]);

        return rows[0];
    };

    const originalAccount = await getRegularAccount();

    assert.ok(originalAccount);

    let requestId;
    let registeredPasskey;
    let finalAssertion;

    const getRequest = async () => {

        const { rows } = await pool.query(`
            SELECT *
            FROM booking_expert_deletion_requests
            WHERE request_id = $1
        `, [requestId]);

        return rows[0];
    };

    const start = () => startExpertDeletion({
        ...context,
        reason: "Synthetic permanent exit test"
    });

    const options = async () => {

        const result =
            await generateExpertDeletionVerification({
                ...context,
                requestId,
                confirmation: "DELETE"
            });

        assert.equal(result.eligible, true);
        assert.ok(result.options.challenge);

        return result.options;
    };

    const complete = (response, overrides = {}) =>
        verifyAndCompleteExpertDeletion({
            ...context,
            requestId,
            confirmation: "DELETE",
            response,
            ...overrides
        });

    const assertActive = async () => {

        const row = await getExpert();

        assert.equal(row.onboarding_status, "active");

        assert.deepEqual(
            await getRegularAccount(),
            originalAccount
        );
    };

    // ============================================
    // ELIGIBILITY
    // ============================================

    await t.test("01 - Expert without passkey is ineligible", async () => {

        const result =
            await getExpertDeletionEligibility(context);

        assert.equal(result.eligible, false);
        assert.equal(result.hasUsablePasskey, false);
        assert.equal(result.passkeyRequired, true);
    });

    await t.test("02 - Deletion cannot start without passkey", async () => {

        await expectError(start, 409);
        await assertActive();
    });

    await t.test("03 - Invalid expert session rejected", async () => {

        await expectError(
            () => getExpertDeletionEligibility({
                ...context,
                sessionId: crypto.randomUUID()
            }),
            401
        );
    });

    await t.test("04 - Cross-expert session rejected", async () => {

        await expectError(
            () => getExpertDeletionEligibility({
                ...context,
                sessionId: otherAuth.sessionId
            }),
            401
        );
    });

    await t.test("05 - Register real virtual passkey", async () => {

        const registration =
            await generateExpertPasskeyRegistration({
                ...context,
                password
            });

        registeredPasskey =
            await verifyExpertPasskeyRegistration({
                ...context,
                response: authenticator.register(
                    registration,
                    { origin: config.origin }
                ),
                deviceName: "Permanent Exit Test Device"
            });

        assert.ok(registeredPasskey.passkeyId);
    });

    await t.test("06 - Expert becomes eligible after registration", async () => {

        const result =
            await getExpertDeletionEligibility(context);

        assert.equal(result.eligible, true);
        assert.equal(result.hasUsablePasskey, true);
        assert.equal(result.regularAccountPreserved, true);
        assert.deepEqual(result.blockers, []);
    });

    // ============================================
    // DELETION REQUEST
    // ============================================

    await t.test("07 - Deletion request created", async () => {

        const result = await start();

        assert.equal(result.eligible, true);

        requestId = result.request.requestId;

        assert.ok(requestId);

        assert.equal(
            result.request.status,
            "pending_verification"
        );

        await assertActive();
    });

    await t.test("08 - Duplicate request returns existing request", async () => {

        const result = await start();

        assert.equal(
            result.request.requestId,
            requestId
        );
    });

    await t.test("09 - Another expert cannot access request", async () => {

        await assert.rejects(
            () => generateExpertDeletionVerification({
                ...otherContext,
                requestId,
                confirmation: "DELETE"
            }),
            error => [400, 403, 404, 409].includes(
                error.statusCode
            )
        );

        await assertActive();
    });

    await t.test("10 - Exact confirmation text required", async () => {

        await expectError(
            () => generateExpertDeletionVerification({
                ...context,
                requestId,
                confirmation: "delete"
            }),
            400
        );
    });

    await t.test("11 - Pending request can be cancelled", async () => {

        await cancelExpertDeletion({
            ...context,
            requestId
        });

        assert.equal(
            (await getRequest()).status,
            "cancelled"
        );

        await assertActive();
    });

    await t.test("12 - Cancelled request cannot be verified", async () => {

        await assert.rejects(
            () => generateExpertDeletionVerification({
                ...context,
                requestId,
                confirmation: "DELETE"
            }),
            error => [400, 404, 409].includes(
                error.statusCode
            )
        );
    });

    await t.test("13 - Fresh request created after cancellation", async () => {

        const previousId = requestId;

        const result = await start();

        requestId = result.request.requestId;

        assert.notEqual(requestId, previousId);
    });

    // ============================================
    // CHALLENGE SECURITY
    // ============================================

    await t.test("14 - Dedicated deletion challenge is generated", async () => {

        const verification = await options();

        assert.equal(
            verification.userVerification,
            "required"
        );

        assert.equal(verification.rpId, config.rpID);

        assert.ok(
            verification.allowCredentials.some(
                item =>
                    item.id === authenticator.credentialId
            )
        );

        const { rows } = await pool.query(`
            SELECT *
            FROM booking_expert_auth_challenges
            WHERE challenge_hash = $1
        `, [
            hashExpertWebAuthnChallenge(
                verification.challenge
            )
        ]);

        assert.equal(rows.length, 1);

        const challenge = rows[0];

        assert.equal(
            challenge.challenge_type,
            "expert_account_deletion"
        );

        assert.equal(
            challenge.expert_id,
            expert.expertId
        );

        assert.equal(
            challenge.session_id,
            context.sessionId
        );

        assert.equal(challenge.consumed_at, null);

        assert.equal(
            new Date(challenge.expires_at) -
            new Date(challenge.created_at),
            300000
        );
    });

    await t.test("15 - Verification bound to initiating session", async () => {

        const verification = await options();

        const response = authenticator.authenticate(
            verification,
            { origin: config.origin }
        );

        await assert.rejects(
            () => complete(response, secondContext),
            error => [400, 401, 403, 409].includes(
                error.statusCode
            )
        );

        await assertActive();
    });

    await t.test("16 - Login challenge cannot authorize deletion", async () => {

        const loginOptions =
            await generateExpertPasskeyAuthentication({
                username: expert.username
            });

        const response = authenticator.authenticate(
            loginOptions,
            { origin: config.origin }
        );

        await assert.rejects(
            () => complete(response),
            error => [400, 401, 403, 409].includes(
                error.statusCode
            )
        );

        await assertActive();
    });

    const invalidCases = [
        {
            name: "Invalid signature",
            overrides: { invalidSignature: true }
        },
        {
            name: "Incorrect origin",
            overrides: {
                origin: "https://invalid.example"
            }
        },
        {
            name: "Incorrect RP ID",
            overrides: { rpID: "invalid.example" }
        },
        {
            name: "Missing user verification",
            overrides: { userVerified: false }
        },
        {
            name: "Missing user presence",
            overrides: { userPresent: false }
        },
        {
            name: "Cross-origin assertion",
            overrides: { crossOrigin: true }
        },
        {
            name: "Incorrect user handle",
            overrides: {
                userHandle: crypto.randomBytes(16)
                    .toString("base64url")
            }
        }
    ];

    for (const [index, item] of invalidCases.entries()) {

        await t.test(
            `${17 + index} - ${item.name} rejected`,
            async () => {

                const verification = await options();

                const response =
                    authenticator.authenticate(
                        verification,
                        {
                            origin: config.origin,
                            ...item.overrides
                        }
                    );

                await assert.rejects(
                    () => complete(response),
                    error => [400, 401, 403].includes(
                        error.statusCode
                    )
                );

                await assertActive();

                assert.equal(
                    (await getRequest()).status,
                    "pending_verification"
                );
            }
        );
    }

    await t.test("24 - Expired challenge rejected", async () => {

        const verification = await options();

        await pool.query(`
            UPDATE booking_expert_auth_challenges
            SET
                created_at =
                    clock_timestamp() - INTERVAL '10 minutes',
                expires_at =
                    clock_timestamp() - INTERVAL '5 minutes'
            WHERE challenge_hash = $1
              AND expert_id = $2
              AND challenge_type = 'expert_account_deletion'
        `, [
            hashExpertWebAuthnChallenge(
                verification.challenge
            ),
            expert.expertId
        ]);

        const response = authenticator.authenticate(
            verification,
            { origin: config.origin }
        );

        await assert.rejects(
            () => complete(response),
            error => [400, 401, 409].includes(
                error.statusCode
            )
        );

        await assertActive();
    });

    await t.test("25 - Failed verification challenge cannot be reused", async () => {

        const verification = await options();

        const invalid = authenticator.authenticate(
            verification,
            {
                origin: config.origin,
                invalidSignature: true
            }
        );

        await assert.rejects(
            () => complete(invalid)
        );

        const valid = authenticator.authenticate(
            verification,
            { origin: config.origin }
        );

        await assert.rejects(
            () => complete(valid)
        );

        await assertActive();
    });

    // ============================================
    // PERMANENT EXIT
    // ============================================

    await t.test("26 - Valid fresh verification completes deletion", async () => {

        const verification = await options();

        finalAssertion = authenticator.authenticate(
            verification,
            { origin: config.origin }
        );

        const result = await complete(finalAssertion);

        assert.equal(result.completed, true);
        assert.equal(result.status, "completed");
        assert.equal(result.regularAccountPreserved, true);
        assert.equal(result.expertId, expert.expertId);
    });

    await t.test("27 - Expert membership permanently revoked", async () => {

        const row = await getExpert();

        assert.equal(row.onboarding_status, "revoked");
        assert.equal(row.is_listed, false);
        assert.equal(row.expert_password_hash, null);
        assert.equal(row.verified_email_version, null);
        assert.equal(row.restriction_type, null);
    });

    await t.test("28 - Deletion request marked completed", async () => {

        const request = await getRequest();

        assert.equal(request.status, "completed");
        assert.ok(request.completed_at);
        assert.ok(request.verified_at);
        assert.equal(request.confirmation_accepted, true);
    });

    await t.test("29 - Every expert session revoked", async () => {

        const { rows } = await pool.query(`
            SELECT COUNT(*)::INTEGER AS count
            FROM booking_expert_auth_sessions
            WHERE expert_id = $1
              AND revoked_at IS NULL
        `, [expert.expertId]);

        assert.equal(rows[0].count, 0);

        assert.equal(
            await findAuthenticatedExpertSession(
                expert.expertId,
                auth.sessionId
            ),
            null
        );
    });

    await t.test("30 - Every refresh token revoked", async () => {

        const { rows } = await pool.query(`
            SELECT COUNT(*)::INTEGER AS count
            FROM booking_expert_refresh_tokens t
            JOIN booking_expert_auth_sessions s
              ON s.session_id = t.session_id
            WHERE s.expert_id = $1
              AND t.revoked_at IS NULL
        `, [expert.expertId]);

        assert.equal(rows[0].count, 0);

        await expectError(
            () => refreshExpertSession(auth.refreshToken),
            401
        );

        await expectError(
            () => refreshExpertSession(
                secondAuth.refreshToken
            ),
            401
        );
    });

    await t.test("31 - Every registered passkey revoked", async () => {

        const { rows } = await pool.query(`
            SELECT revoked_at
            FROM booking_expert_passkeys
            WHERE expert_id = $1
        `, [expert.expertId]);

        assert.ok(rows.length > 0);

        assert.ok(
            rows.every(row => row.revoked_at !== null)
        );
    });

    await t.test("32 - Outstanding challenges invalidated", async () => {

        const { rows } = await pool.query(`
            SELECT COUNT(*)::INTEGER AS count
            FROM booking_expert_auth_challenges
            WHERE expert_id = $1
              AND consumed_at IS NULL
        `, [expert.expertId]);

        assert.equal(rows[0].count, 0);
    });

    await t.test("33 - Professional profile archived", async () => {

        const { rows } = await pool.query(`
            SELECT publication_status
            FROM booking_expert_profiles
            WHERE expert_id = $1
        `, [expert.expertId]);

        assert.equal(rows.length, 1);

        assert.equal(
            rows[0].publication_status,
            "archived"
        );
    });

    await t.test("34 - Expert absent from public discovery", async () => {

        const { rowCount } = await pool.query(`
            SELECT expert_id
            FROM booking_public_expert_profiles
            WHERE expert_id = $1
        `, [expert.expertId]);

        assert.equal(rowCount, 0);
    });

    await t.test("35 - Regular account completely preserved", async () => {

        assert.deepEqual(
            await getRegularAccount(),
            originalAccount
        );
    });

    await t.test("36 - Expert Dashboard no longer available", async () => {

        const result = await getExpertMembershipStatus(
            expert.userId
        );

        assert.equal(result.isExpert, false);
        assert.equal(result.showExpertDashboard, false);
        assert.equal(result.canReactivate, false);
    });

    await t.test("37 - Revoked expert cannot log in", async () => {

        await expectError(
            () => login(expert),
            401
        );
    });

    await t.test("38 - Permanent exit cannot be self-reversed", async () => {

        await assert.rejects(
            () => reactivateExpertMembership({
                userId: expert.userId,
                password,
                confirmation: true
            })
        );

        assert.equal(
            (await getExpert()).onboarding_status,
            "revoked"
        );
    });

    await t.test("39 - Completed deletion assertion cannot be replayed", async () => {

        await assert.rejects(
            () => complete(finalAssertion)
        );

        assert.equal(
            (await getRequest()).status,
            "completed"
        );
    });

    await t.test("40 - Other expert remains unaffected", async () => {

        const session =
            await findAuthenticatedExpertSession(
                otherExpert.expertId,
                otherAuth.sessionId
            );

        assert.ok(session);

        assert.ok(
            (await login(otherExpert)).accessToken
        );
    });

    await t.test("41 - Permanent exit recorded in audit log", async () => {

        const { rows } = await pool.query(`
            SELECT action
            FROM admin_audit_logs
            WHERE target_type = 'expert'
              AND target_id = $1
              AND action =
                  'expert_membership_permanently_revoked'
        `, [expert.expertId]);

        assert.equal(rows.length, 1);
    });

    console.log(
        "[COMPLETE] R2 permanent exit integration finished"
    );

    console.log(
        "[CLEANUP] Synthetic fixtures retained in test database"
    );
});