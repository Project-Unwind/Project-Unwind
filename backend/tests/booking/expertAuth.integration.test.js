import assert from "node:assert/strict";
import test from "node:test";
import crypto from "node:crypto";
import dotenv from "dotenv";

dotenv.config();

const EXPECTED_DB_HOST =
    "ep-lucky-fire-aod5nz60-pooler.c-2.ap-southeast-1.aws.neon.tech";

test(
    "M3 Expert Authentication Integration",
    {
        skip:
            process.env.BOOKING_INTEGRATION_TESTS !== "true",
        timeout: 600000
    },
    async (t) => {

        // ============================================
        // DATABASE SAFETY GUARD
        // ============================================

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

        const { default: pool } =
            await import("../../src/config/database.js");

        const {
            createPasswordHash
        } = await import(
            "../../src/services/password.service.js"
        );

        const {
            loginExpert,
            refreshExpertSession
        } = await import(
            "../../src/services/booking/expertAuth.service.js"
        );

        const {
            getCurrentExpert,
            getExpertSessions,
            logoutExpert,
            logoutAllExpertDevices,
            revokeExpertDevice
        } = await import(
            "../../src/services/booking/expertSession.service.js"
        );

        const {
            requestExpertPasswordReset,
            resetExpertPassword
        } = await import(
            "../../src/services/booking/expertPassword.service.js"
        );

        const {
            verifyExpertAccessToken,
            verifyExpertRefreshToken,
            hashExpertRefreshToken,
            validateExpertAuthConfiguration
        } = await import(
            "../../src/utils/booking/expertTokens.js"
        );

        const {
            findAuthenticatedExpertSession
        } = await import(
            "../../src/models/booking/expertSession.model.js"
        );

        const {
            default: express
        } = await import("express");

        const {
            default: cookieParser
        } = await import("cookie-parser");

        const {
            default: expertAuthRoutes
        } = await import(
            "../../src/routes/booking/expertAuth.routes.js"
        );

        const runId =
            crypto.randomBytes(5).toString("hex");

        const createdUserIds = [];

        const originalPassword =
            "SyntheticExpert2026!";

        const newPassword =
            "UpdatedExpert2026!";

        let server;

        // ============================================
        // AUTOMATIC CLEANUP
        // ============================================

        t.after(async () => {
            try {
                if (server) {
                    await new Promise((resolve, reject) => {
                        server.close(error =>
                            error ? reject(error) : resolve()
                        );
                    });
                }

                if (createdUserIds.length > 0) {

                    await pool.query(
                        `
                        DELETE FROM booking_experts
                        WHERE user_id = ANY($1::uuid[])
                        `,
                        [createdUserIds]
                    );

                    await pool.query(
                        `
                        DELETE FROM email_logs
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

        // ============================================
        // SYNTHETIC EXPERT FIXTURE
        // ============================================

        const createExpert = async (label) => {

            const username =
                `m3_${label}_${runId}`;

            const email =
                `${username}@example.invalid`;

            const passwordHash =
                await createPasswordHash(
                    originalPassword
                );

            const userResult = await pool.query(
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
                    email,
                    username,
                    passwordHash
                ]
            );

            const user = userResult.rows[0];

            createdUserIds.push(user.user_id);

            const expertResult = await pool.query(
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
                expertId:
                    expertResult.rows[0].expert_id,
                userId: user.user_id,
                username,
                email
            };
        };

        const expert = await createExpert("primary");
        const otherExpert = await createExpert("other");

        const login = (
            account = expert,
            password = originalPassword
        ) => loginExpert({
            username: account.username,
            password,
            device: {
                deviceName: "Integration Test Device",
                browser: "Test Browser",
                operatingSystem: "Test OS",
                ipAddress: "127.0.0.1"
            }
        });

        const context = (auth) => ({
            expertId: auth.expert.expertId,
            sessionId: auth.sessionId
        });

        const expectError = async (
            callback,
            statusCode
        ) => {
            await assert.rejects(
                callback,
                error => error.statusCode === statusCode
            );
        };

        const getSession = async (sessionId) => {
            const { rows } = await pool.query(
                `
                SELECT *
                FROM booking_expert_auth_sessions
                WHERE session_id = $1
                `,
                [sessionId]
            );

            return rows[0];
        };

        const getTokens = async (sessionId) => {
            const { rows } = await pool.query(
                `
                SELECT *
                FROM booking_expert_refresh_tokens
                WHERE session_id = $1
                ORDER BY generation
                `,
                [sessionId]
            );

            return rows;
        };

        const assertRevoked = async (
            auth,
            reason
        ) => {
            const session =
                await getSession(auth.sessionId);

            assert.ok(session.revoked_at);

            if (reason) {
                assert.equal(
                    session.revocation_reason,
                    reason
                );
            }

            const tokens =
                await getTokens(auth.sessionId);

            assert.ok(tokens.length > 0);

            assert.ok(
                tokens.every(token => token.revoked_at)
            );

            assert.equal(
                await findAuthenticatedExpertSession(
                    auth.expert.expertId,
                    auth.sessionId
                ),
                null
            );
        };

        // ============================================
        // BATCH 1 — AUTHENTICATION AND JWT
        // ============================================

        await t.test("01 - JWT configuration valid", () => {
            assert.equal(
                validateExpertAuthConfiguration(),
                true
            );
        });

        await t.test("02 - Reused expert secrets rejected", () => {

            const original =
                process.env.BOOKING_EXPERT_REFRESH_SECRET;

            try {
                process.env.BOOKING_EXPERT_REFRESH_SECRET =
                    process.env.BOOKING_EXPERT_ACCESS_SECRET;

                assert.throws(
                    validateExpertAuthConfiguration
                );
            } finally {
                process.env.BOOKING_EXPERT_REFRESH_SECRET =
                    original;
            }
        });

        await t.test("03 - Ordinary JWT secret reuse rejected", () => {

            const original =
                process.env.JWT_ACCESS_SECRET;

            try {
                process.env.JWT_ACCESS_SECRET =
                    process.env.BOOKING_EXPERT_ACCESS_SECRET;

                assert.throws(
                    validateExpertAuthConfiguration
                );
            } finally {
                if (original === undefined) {
                    delete process.env.JWT_ACCESS_SECRET;
                } else {
                    process.env.JWT_ACCESS_SECRET =
                        original;
                }
            }
        });

        let auth;

        await t.test("04 - Valid expert login", async () => {
            auth = await login();

            assert.ok(auth.accessToken);
            assert.ok(auth.refreshToken);
            assert.ok(auth.sessionId);

            assert.equal(
                auth.expert.expertId,
                expert.expertId
            );
        });

        await t.test("05 - Incorrect password rejected", async () => {
            await expectError(
                () => login(expert, "IncorrectPassword!"),
                401
            );
        });

        await t.test("06 - Unknown expert rejected", async () => {
            await expectError(
                () => login({
                    username: `unknown_${runId}`
                }),
                401
            );
        });

        await t.test("07 - Username is case insensitive", async () => {
            const result = await login({
                username: expert.username.toUpperCase()
            });

            assert.equal(
                result.expert.expertId,
                expert.expertId
            );
        });

        await t.test("08 - Access token claims valid", () => {
            const claims =
                verifyExpertAccessToken(auth.accessToken);

            assert.equal(claims.sub, expert.expertId);
            assert.equal(claims.sid, auth.sessionId);
            assert.equal(claims.purpose, "expert_access");
            assert.equal(claims.aud, "unwind-expert-api");

            assert.ok(claims.exp - claims.iat <= 900);
        });

        await t.test("09 - Refresh token claims valid", () => {
            const claims =
                verifyExpertRefreshToken(auth.refreshToken);

            assert.equal(claims.sub, expert.expertId);
            assert.equal(claims.sid, auth.sessionId);
            assert.equal(claims.generation, 0);
            assert.equal(claims.purpose, "expert_refresh");
        });

        await t.test("10 - Access and refresh tokens isolated", () => {
            assert.throws(
                () => verifyExpertAccessToken(
                    auth.refreshToken
                )
            );

            assert.throws(
                () => verifyExpertRefreshToken(
                    auth.accessToken
                )
            );
        });

        await t.test("11 - Tampered token rejected", () => {
            assert.throws(
                () => verifyExpertAccessToken(
                    auth.accessToken + "invalid"
                )
            );
        });

        await t.test("12 - Refresh token stored as hash", async () => {
            const session =
                await getSession(auth.sessionId);

            const tokens =
                await getTokens(auth.sessionId);

            assert.equal(tokens.length, 1);

            assert.equal(
                session.refresh_token_hash,
                hashExpertRefreshToken(auth.refreshToken)
            );

            assert.equal(
                tokens[0].token_hash,
                session.refresh_token_hash
            );

            assert.notEqual(
                tokens[0].token_hash,
                auth.refreshToken
            );
        });

        // ============================================
        // BATCH 2 — REFRESH ROTATION AND REPLAY
        // ============================================

        let rotated;

        await t.test("13 - Refresh rotation succeeds", async () => {

            rotated = await refreshExpertSession(
                auth.refreshToken
            );

            assert.equal(
                rotated.sessionId,
                auth.sessionId
            );

            assert.notEqual(
                rotated.refreshToken,
                auth.refreshToken
            );

            assert.equal(
                new Date(rotated.sessionExpiresAt).getTime(),
                new Date(auth.sessionExpiresAt).getTime()
            );

            assert.equal(
                verifyExpertRefreshToken(
                    rotated.refreshToken
                ).generation,
                1
            );
        });

        await t.test("14 - Rotation consumes previous token", async () => {

            const tokens =
                await getTokens(auth.sessionId);

            assert.equal(tokens.length, 2);
            assert.ok(tokens[0].consumed_at);
            assert.equal(tokens[1].consumed_at, null);

            assert.equal(
                tokens[1].token_hash,
                hashExpertRefreshToken(
                    rotated.refreshToken
                )
            );
        });

        await t.test("15 - Refresh replay revokes token family", async () => {

            await expectError(
                () => refreshExpertSession(
                    auth.refreshToken
                ),
                401
            );

            await assertRevoked(auth, "token_reuse");

            const session =
                await getSession(auth.sessionId);

            assert.ok(session.replay_detected_at);
        });

        await t.test("16 - Replacement token rejected after replay", async () => {
            await expectError(
                () => refreshExpertSession(
                    rotated.refreshToken
                ),
                401
            );
        });

        await t.test("17 - Concurrent refresh detects replay", async () => {

            const current = await login();

            const results = await Promise.allSettled([
                refreshExpertSession(current.refreshToken),
                refreshExpertSession(current.refreshToken)
            ]);

            assert.equal(
                results.filter(
                    item => item.status === "fulfilled"
                ).length,
                1
            );

            assert.equal(
                results.filter(
                    item => item.status === "rejected"
                ).length,
                1
            );

            await assertRevoked(
                current,
                "token_reuse"
            );
        });

        // ============================================
        // BATCH 3 — SESSION MANAGEMENT
        // ============================================

        let deviceA;
        let deviceB;
        let foreignDevice;

        await t.test("18 - Multiple device sessions supported", async () => {
            deviceA = await login();
            deviceB = await login();
            foreignDevice = await login(otherExpert);

            assert.notEqual(
                deviceA.sessionId,
                deviceB.sessionId
            );
        });

        await t.test("19 - Current expert profile is safe", async () => {

            const profile = await getCurrentExpert(
                context(deviceA)
            );

            assert.equal(
                profile.expertId,
                expert.expertId
            );

            assert.equal(
                profile.session.sessionId,
                deviceA.sessionId
            );

            assert.equal(
                profile.expert_password_hash,
                undefined
            );

            assert.equal(
                profile.refreshToken,
                undefined
            );
        });

        await t.test("20 - Active device listing", async () => {

            const sessions = await getExpertSessions(
                context(deviceA)
            );

            assert.ok(
                sessions.some(
                    session =>
                        session.sessionId === deviceA.sessionId &&
                        session.isCurrent === true
                )
            );

            assert.ok(
                sessions.some(
                    session =>
                        session.sessionId === deviceB.sessionId
                )
            );

            assert.ok(
                !sessions.some(
                    session =>
                        session.sessionId === foreignDevice.sessionId
                )
            );
        });

        await t.test("21 - Cannot revoke another expert's device", async () => {

            await expectError(
                () => revokeExpertDevice({
                    ...context(deviceA),
                    targetSessionId: foreignDevice.sessionId
                }),
                404
            );

            assert.equal(
                (await getSession(
                    foreignDevice.sessionId
                )).revoked_at,
                null
            );
        });

        await t.test("22 - Remote device revocation", async () => {

            const result = await revokeExpertDevice({
                ...context(deviceA),
                targetSessionId: deviceB.sessionId
            });

            assert.equal(result.revoked, true);
            assert.equal(result.currentSessionRevoked, false);

            await assertRevoked(
                deviceB,
                "device_revoked"
            );
        });

        await t.test("23 - Current device logout", async () => {

            const result = await logoutExpert(
                context(deviceA)
            );

            assert.equal(result.loggedOut, true);

            await assertRevoked(deviceA, "logout");
        });

        await t.test("24 - Logout all devices", async () => {

            const first = await login();
            const second = await login();

            const result = await logoutAllExpertDevices(
                context(first)
            );

            assert.ok(result.revokedSessions >= 2);

            await assertRevoked(first, "logout_all");
            await assertRevoked(second, "logout_all");
        });

        // ============================================
        // BATCH 4 — PASSWORD RECOVERY
        // ============================================

        let resetToken;
        let recoverySession;
        let secondRecoverySession;

        const capturedEmails = [];

        const mockReset = async (payload) => {
            assert.ok(
                payload.recipientEmail.endsWith(
                    "@example.invalid"
                )
            );

            capturedEmails.push(payload);

            return {
                success: true,
                messageId: "mock-reset-message"
            };
        };

        await t.test("25 - Password reset request", async () => {

            recoverySession = await login();
            secondRecoverySession = await login();

            await requestExpertPasswordReset(
                { username: expert.username },
                { sendReset: mockReset }
            );

            assert.equal(capturedEmails.length, 1);

            resetToken = capturedEmails[0].resetToken;

            assert.match(
                resetToken,
                /^[A-Za-z0-9_-]{43}$/
            );
        });

        await t.test("26 - Password reset token stored securely", async () => {

            const { rows } = await pool.query(
                `
                SELECT *
                FROM booking_expert_auth_challenges
                WHERE expert_id = $1
                  AND challenge_type = 'password_reset'
                  AND consumed_at IS NULL
                `,
                [expert.expertId]
            );

            assert.equal(rows.length, 1);

            assert.equal(
                rows[0].challenge_hash,
                crypto.createHash("sha256")
                    .update(resetToken)
                    .digest("hex")
            );

            assert.notEqual(
                rows[0].challenge_hash,
                resetToken
            );

            assert.ok(rows[0].email_identity_version);
        });

        await t.test("27 - Password reset resend cooldown", async () => {

            await requestExpertPasswordReset(
                { username: expert.username },
                { sendReset: mockReset }
            );

            assert.equal(capturedEmails.length, 1);
        });

        await t.test("28 - Unknown expert receives generic response", async () => {

            const unknown =
                await requestExpertPasswordReset(
                    { username: `unknown_${runId}` },
                    { sendReset: mockReset }
                );

            const known =
                await requestExpertPasswordReset(
                    { username: expert.username },
                    { sendReset: mockReset }
                );

            assert.deepEqual(unknown, known);
            assert.equal(capturedEmails.length, 1);
        });

        await t.test("29 - Weak replacement password rejected", async () => {

            await expectError(
                () => resetExpertPassword({
                    token: resetToken,
                    newPassword: "weak"
                }),
                400
            );
        });

        await t.test("30 - Unknown reset token rejected", async () => {

            await expectError(
                () => resetExpertPassword({
                    token: crypto.randomBytes(32)
                        .toString("base64url"),
                    newPassword
                }),
                400
            );
        });

        await t.test("31 - Concurrent reset succeeds only once", async () => {

            const results = await Promise.allSettled([
                resetExpertPassword({
                    token: resetToken,
                    newPassword
                }),
                resetExpertPassword({
                    token: resetToken,
                    newPassword
                })
            ]);

            assert.equal(
                results.filter(
                    result => result.status === "fulfilled"
                ).length,
                1
            );

            assert.equal(
                results.filter(
                    result => result.status === "rejected"
                ).length,
                1
            );
        });

        await t.test("32 - Password reset revokes every session", async () => {

            await assertRevoked(
                recoverySession,
                "password_reset"
            );

            await assertRevoked(
                secondRecoverySession,
                "password_reset"
            );
        });

        await t.test("33 - Reset token cannot be reused", async () => {

            await expectError(
                () => resetExpertPassword({
                    token: resetToken,
                    newPassword
                }),
                400
            );
        });

        await t.test("34 - Old password rejected after reset", async () => {
            await expectError(
                () => login(),
                401
            );
        });

        await t.test("35 - New password works", async () => {
            const result =
                await login(expert, newPassword);

            assert.ok(result.accessToken);
        });

        // ============================================
        // BATCH 5 — DATABASE SECURITY TRIGGERS
        // ============================================

        await t.test("36 - Linked account suspension revokes sessions", async () => {

            const current =
                await login(expert, newPassword);

            await pool.query(
                `
                UPDATE users
                SET account_status = 'suspended'
                WHERE user_id = $1
                `,
                [expert.userId]
            );

            await assertRevoked(
                current,
                "account_ineligible"
            );

            await expectError(
                () => login(expert, newPassword),
                401
            );

            await pool.query(
                `
                UPDATE users
                SET account_status = 'active'
                WHERE user_id = $1
                `,
                [expert.userId]
            );

            await expectError(
                () => refreshExpertSession(
                    current.refreshToken
                ),
                401
            );

            await assertRevoked(current);
        });

        await t.test("37 - Expert suspension permanently revokes sessions", async () => {

            const current =
                await login(expert, newPassword);

            await pool.query(
                `
                UPDATE booking_experts
                SET onboarding_status = 'suspended'
                WHERE expert_id = $1
                `,
                [expert.expertId]
            );

            await assertRevoked(
                current,
                "expert_ineligible"
            );

            await pool.query(
                `
                UPDATE booking_experts
                SET onboarding_status = 'active'
                WHERE expert_id = $1
                `,
                [expert.expertId]
            );

            await expectError(
                () => refreshExpertSession(
                    current.refreshToken
                ),
                401
            );
        });

        await t.test("38 - Email verification loss revokes sessions", async () => {

            const current =
                await login(expert, newPassword);

            await pool.query(
                `
                UPDATE users
                SET email_verified = FALSE
                WHERE user_id = $1
                `,
                [expert.userId]
            );

            await assertRevoked(
                current,
                "email_unverified"
            );

            await pool.query(
                `
                UPDATE users
                SET email_verified = TRUE
                WHERE user_id = $1
                `,
                [expert.userId]
            );

            await expectError(
                () => refreshExpertSession(
                    current.refreshToken
                ),
                401
            );
        });

        await t.test("39 - Email identity change invalidates sessions", async () => {

            const current = await login(otherExpert);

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

            await assertRevoked(
                current,
                "email_identity_changed"
            );

            await pool.query(
                `
                UPDATE users
                SET email_verified = TRUE
                WHERE user_id = $1
                `,
                [otherExpert.userId]
            );

            await expectError(
                () => login(otherExpert),
                401
            );
        });

        // ============================================
        // BATCH 6 — HTTP INTEGRATION
        // ============================================

        const app = express();

        app.use(express.json());
        app.use(cookieParser());

        const { authenticate } = await import(
    "../../src/middleware/authenticate.js"
);

app.get(
    "/api/test/ordinary-auth",
    authenticate,
    (req, res) => {
        res.status(200).json({
            success: true,
            user: req.user
        });
    }
);

        app.use(
            "/api/booking/expert/auth",
            expertAuthRoutes
        );

        app.use((error, req, res, next) => {
            res.status(error.statusCode || 500).json({
                success: false,
                message: error.message
            });
        });

        await new Promise((resolve, reject) => {
            server = app.listen(
                0,
                "127.0.0.1",
                resolve
            );

            server.once("error", reject);
        });

        const baseUrl =
            `http://127.0.0.1:${server.address().port}` +
            "/api/booking/expert/auth";

        const request = async (
            path,
            {
                method = "GET",
                token,
                cookie,
                body,
                origin = process.env.FRONTEND_URL
            } = {}
        ) => {

            const headers = {
                "Content-Type": "application/json"
            };

            if (origin) {
                headers.Origin = origin;
            }

            if (token) {
                headers.Authorization = `Bearer ${token}`;
            }

            if (cookie) {
                headers.Cookie = cookie;
            }

            const response = await fetch(
                `${baseUrl}${path}`,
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
                headers: response.headers,
                data: await response.json()
            };
        };

        let httpAuth;
        let refreshCookie;

        await t.test("40 - HTTP login rejects foreign origin", async () => {

            const result = await request("/login", {
                method: "POST",
                origin: "https://invalid.example",
                body: {
                    username: expert.username,
                    password: newPassword
                }
            });

            assert.equal(result.status, 403);
        });

        await t.test("41 - HTTP login rejects missing origin", async () => {

            const result = await request("/login", {
                method: "POST",
                origin: null,
                body: {
                    username: expert.username,
                    password: newPassword
                }
            });

            assert.equal(result.status, 403);
        });

        await t.test("42 - Protected endpoint rejects missing JWT", async () => {

            const result = await request("/me");

            assert.equal(result.status, 401);
        });

        await t.test("43 - HTTP login sets protected refresh cookie", async () => {

            const result = await request("/login", {
                method: "POST",
                body: {
                    username: expert.username,
                    password: newPassword
                }
            });

            assert.equal(result.status, 200);

            httpAuth = result.data.data;

            assert.ok(httpAuth.accessToken);
            assert.equal(httpAuth.refreshToken, undefined);

            const cookie =
                result.headers.get("set-cookie");

            assert.ok(cookie);

            assert.match(
                cookie,
                /^unwind_expert_refresh=/
            );

            assert.match(cookie, /HttpOnly/i);

            assert.match(
                cookie,
                /Path=\/api\/booking\/expert\/auth/i
            );

            assert.equal(
                result.headers.get("cache-control"),
                "no-store"
            );

            refreshCookie = cookie.split(";")[0];
        });

        await t.test("44 - HTTP current expert endpoint", async () => {

            const result = await request("/me", {
                token: httpAuth.accessToken
            });

            assert.equal(result.status, 200);

            assert.equal(
                result.data.data.expertId,
                expert.expertId
            );
        });

        await t.test("45 - HTTP session listing", async () => {

            const result = await request("/sessions", {
                token: httpAuth.accessToken
            });

            assert.equal(result.status, 200);
            assert.ok(Array.isArray(result.data.data));
        });

        await t.test("46 - HTTP refresh rotates cookie", async () => {

            const result = await request("/refresh", {
                method: "POST",
                cookie: refreshCookie
            });

            assert.equal(result.status, 200);

            const nextCookie =
                result.headers.get("set-cookie")
                    .split(";")[0];

            assert.notEqual(
                nextCookie,
                refreshCookie
            );

            assert.equal(
                result.data.data.refreshToken,
                undefined
            );

            refreshCookie = nextCookie;
            httpAuth = result.data.data;
        });

        await t.test("47 - HTTP logout revokes session", async () => {

            const result = await request("/logout", {
                method: "POST",
                token: httpAuth.accessToken,
                cookie: refreshCookie
            });

            assert.equal(result.status, 200);

            assert.equal(
                result.data.data.loggedOut,
                true
            );

            await assertRevoked(
                httpAuth,
                "logout"
            );
        });

        await t.test("48 - Revoked HTTP access token rejected", async () => {

            const result = await request("/me", {
                token: httpAuth.accessToken
            });

            assert.equal(result.status, 401);
        });

        // ============================================
        // BATCH 7 — SECURITY EVENT INTEGRITY
        // ============================================

        await t.test("49 - Security events persisted", async () => {

            const { rows } = await pool.query(
                `
                SELECT event_type, metadata
                FROM booking_expert_security_events
                WHERE expert_id = $1
                `,
                [expert.expertId]
            );

            const eventTypes = new Set(
                rows.map(row => row.event_type)
            );

            for (const eventType of [
                "login_success",
                "refresh_token_reuse",
                "session_logout",
                "all_sessions_revoked",
                "device_revoked",
                "password_reset_requested",
                "password_reset_completed"
            ]) {
                assert.ok(
                    eventTypes.has(eventType),
                    `Missing event: ${eventType}`
                );
            }
        });

        await t.test("50 - Security metadata contains no credentials", async () => {

            const { rows } = await pool.query(
                `
                SELECT metadata
                FROM booking_expert_security_events
                WHERE expert_id = $1
                `,
                [expert.expertId]
            );

            assert.ok(rows.length > 0);

            for (const row of rows) {
                for (const key of Object.keys(row.metadata)) {
                    assert.equal(
                        key,
                        "revokedSessions"
                    );

                    assert.ok(
                        Number.isSafeInteger(
                            row.metadata[key]
                        )
                    );
                }
            }
        });
// ============================================
// BATCH 8 — FINAL SECURITY COVERAGE
// ============================================

const { default: jwt } = await import(
    "jsonwebtoken"
);

const {
    generateAccessToken,
    generateRefreshToken
} = await import(
    "../../src/utils/generateTokens.js"
);

const { default: brevoClient } = await import(
    "../../src/config/brevo.js"
);

const { sendTransactionalEmail } = await import(
    "../../src/services/email.service.js"
);

const {
    setExpertRefreshCookie,
    clearExpertRefreshCookie
} = await import(
    "../../src/utils/booking/expertCookies.js"
);

const finalExpert = await createExpert("final");
const finalEmails = [];

const finalPassword = "FinalExpertPassword2026!";

let simulateEmailFailure = false;

const transport = brevoClient.transactionalEmails;

assert.equal(
    brevoClient.transactionalEmails,
    transport
);

t.mock.method(
    transport,
    "sendTransacEmail",
    async (payload) => {

        for (const recipient of payload.to) {
            assert.ok(
                recipient.email.endsWith(
                    "@example.invalid"
                ),
                "Non-synthetic email blocked"
            );
        }

        if (simulateEmailFailure) {
            throw new Error(
                "SYNTHETIC_SENSITIVE_PROVIDER_SECRET"
            );
        }

        finalEmails.push(payload);

        return {
            messageId: `mock-${crypto.randomUUID()}`
        };
    }
);

const finalLogin = (
    password = originalPassword
) => login(finalExpert, password);

const extractResetToken = (email) => {
    const content = [
        email.textContent || "",
        email.htmlContent || ""
    ].join("\n");

    const match = content.match(
        /#token=([A-Za-z0-9_-]{43})/
    );

    assert.ok(
        match,
        "Password reset token missing from email"
    );

    return match[1];
};


// ============================================
// 51 — EXPIRED ACCESS TOKEN
// ============================================

await t.test(
    "51 - Expired access token rejected",
    async () => {

        const current = await finalLogin();

        const claims = jwt.decode(
            current.accessToken
        );

        const now = Math.floor(
            Date.now() / 1000
        );

        const expiredToken = jwt.sign(
            {
                ...claims,
                iat: now - 1000,
                exp: now - 100
            },
            process.env.BOOKING_EXPERT_ACCESS_SECRET,
            {
                algorithm: "HS256"
            }
        );

        assert.throws(
            () => verifyExpertAccessToken(
                expiredToken
            ),
            error => error.statusCode === 401
        );

        const result = await request("/me", {
            token: expiredToken
        });

        assert.equal(result.status, 401);
    }
);


// ============================================
// 52 — EXPIRED REFRESH TOKEN
// ============================================

await t.test(
    "52 - Expired refresh token rejected",
    async () => {

        const current = await finalLogin();

        const claims = jwt.decode(
            current.refreshToken
        );

        const now = Math.floor(
            Date.now() / 1000
        );

        const expiredToken = jwt.sign(
            {
                ...claims,
                iat: now - 1000,
                exp: now - 100
            },
            process.env.BOOKING_EXPERT_REFRESH_SECRET,
            {
                algorithm: "HS256"
            }
        );

        await expectError(
            () => refreshExpertSession(
                expiredToken
            ),
            401
        );

        const result = await request("/refresh", {
            method: "POST",
            cookie:
                `unwind_expert_refresh=${expiredToken}`
        });

        assert.equal(result.status, 401);
    }
);


// ============================================
// 53 — ORDINARY ACCESS TOKEN ISOLATION
// ============================================

await t.test(
    "53 - Ordinary access token rejected by expert API",
    async () => {

        const ordinaryToken = generateAccessToken({
            user_id: finalExpert.userId,
            role: "user"
        });

        const result = await request("/me", {
            token: ordinaryToken
        });

        assert.equal(result.status, 401);

        assert.throws(
            () => verifyExpertAccessToken(
                ordinaryToken
            )
        );
    }
);


// ============================================
// 54 — ORDINARY REFRESH TOKEN ISOLATION
// ============================================

await t.test(
    "54 - Ordinary refresh token rejected by expert API",
    async () => {

        const ordinaryToken = generateRefreshToken({
            user_id: finalExpert.userId,
            role: "user"
        });

        const result = await request("/refresh", {
            method: "POST",
            cookie:
                `unwind_expert_refresh=${ordinaryToken}`
        });

        assert.equal(result.status, 401);
    }
);


// ============================================
// 55 — REVERSE AUTHENTICATION ISOLATION
// ============================================

await t.test(
    "55 - Expert token rejected by ordinary middleware",
    async () => {

        const current = await finalLogin();

        const ordinaryUrl =
            `http://127.0.0.1:${server.address().port}` +
            "/api/test/ordinary-auth";

        const ordinaryToken = generateAccessToken({
            user_id: finalExpert.userId,
            role: "user"
        });

        const validResponse = await fetch(
            ordinaryUrl,
            {
                headers: {
                    Authorization:
                        `Bearer ${ordinaryToken}`
                },
                signal: AbortSignal.timeout(20000)
            }
        );

        assert.equal(validResponse.status, 200);
        await validResponse.json();

        const invalidResponse = await fetch(
            ordinaryUrl,
            {
                headers: {
                    Authorization:
                        `Bearer ${current.accessToken}`
                },
                signal: AbortSignal.timeout(20000)
            }
        );

        assert.equal(invalidResponse.status, 401);
        await invalidResponse.json();
    }
);


// ============================================
// 56 — HTTP PASSWORD RESET REQUEST
// ============================================

let finalResetToken;

await t.test(
    "56 - HTTP forgot password sends reset email",
    async () => {

        const result = await request(
            "/forgot-password",
            {
                method: "POST",
                body: {
                    username: finalExpert.username
                }
            }
        );

        assert.equal(result.status, 200);
        assert.equal(finalEmails.length, 1);

        assert.equal(
            finalEmails[0].to[0].email,
            finalExpert.email
        );

        finalResetToken = extractResetToken(
            finalEmails[0]
        );

        assert.match(
            finalResetToken,
            /^[A-Za-z0-9_-]{43}$/
        );

        assert.ok(
            !JSON.stringify(result.data).includes(
                finalResetToken
            )
        );
    }
);


// ============================================
// 57 — EXPIRED PASSWORD RESET TOKEN
// ============================================

await t.test(
    "57 - Expired password reset token rejected",
    async () => {

        const tokenHash = crypto
            .createHash("sha256")
            .update(finalResetToken)
            .digest("hex");

        const result = await pool.query(
            `
            UPDATE booking_expert_auth_challenges
            SET
                created_at =
                    clock_timestamp() - INTERVAL '20 minutes',
                expires_at =
                    clock_timestamp() - INTERVAL '5 minutes'
            WHERE expert_id = $1
              AND challenge_hash = $2
              AND challenge_type = 'password_reset'
            `,
            [
                finalExpert.expertId,
                tokenHash
            ]
        );

        assert.equal(result.rowCount, 1);

        const response = await request(
            "/reset-password",
            {
                method: "POST",
                body: {
                    token: finalResetToken,
                    newPassword: finalPassword
                }
            }
        );

        assert.equal(response.status, 400);
    }
);


// ============================================
// 58 — HTTP PASSWORD RESET COMPLETION
// ============================================

await t.test(
    "58 - HTTP password reset completes successfully",
    async () => {

        const current = await finalLogin();

        const requestResult = await request(
            "/forgot-password",
            {
                method: "POST",
                body: {
                    username: finalExpert.username
                }
            }
        );

        assert.equal(requestResult.status, 200);
        assert.equal(finalEmails.length, 2);

        const replacementToken = extractResetToken(
            finalEmails[1]
        );

        assert.notEqual(
            replacementToken,
            finalResetToken
        );

        const resetResult = await request(
            "/reset-password",
            {
                method: "POST",
                body: {
                    token: replacementToken,
                    newPassword: finalPassword
                }
            }
        );

        assert.equal(resetResult.status, 200);

        await assertRevoked(
            current,
            "password_reset"
        );

        await expectError(
            () => finalLogin(originalPassword),
            401
        );

        const updated = await finalLogin(
            finalPassword
        );

        assert.ok(updated.accessToken);
    }
);


// ============================================
// 59 — HTTP REMOTE DEVICE REVOCATION
// ============================================

await t.test(
    "59 - HTTP remote device revocation",
    async () => {

        const first = await finalLogin(
            finalPassword
        );

        const second = await finalLogin(
            finalPassword
        );

        const result = await request(
            `/sessions/${second.sessionId}`,
            {
                method: "DELETE",
                token: first.accessToken
            }
        );

        assert.equal(result.status, 200);

        await assertRevoked(
            second,
            "device_revoked"
        );

        const active = await request("/me", {
            token: first.accessToken
        });

        assert.equal(active.status, 200);
    }
);


// ============================================
// 60 — HTTP LOGOUT ALL
// ============================================

await t.test(
    "60 - HTTP logout all revokes every device",
    async () => {

        const first = await finalLogin(
            finalPassword
        );

        const second = await finalLogin(
            finalPassword
        );

        const result = await request(
            "/logout-all",
            {
                method: "POST",
                token: first.accessToken
            }
        );

        assert.equal(result.status, 200);

        assert.ok(
            result.data.data.revokedSessions >= 2
        );

        await assertRevoked(first, "logout_all");
        await assertRevoked(second, "logout_all");

        const cookie =
            result.headers.get("set-cookie");

        assert.ok(cookie);

        assert.match(
            cookie,
            /^unwind_expert_refresh=;/
        );

        assert.match(cookie, /Expires=/i);
    }
);


// ============================================
// 61 — PRODUCTION COOKIE SECURITY
// ============================================

await t.test(
    "61 - Production cookie attributes enforced",
    () => {

        const originalEnv = process.env.NODE_ENV;

        let captured;

        const response = {
            cookie(name, value, options) {
                captured = {
                    name,
                    value,
                    options
                };
            },

            clearCookie(name, options) {
                captured = {
                    name,
                    options
                };
            }
        };

        try {

            process.env.NODE_ENV = "production";

            setExpertRefreshCookie(
                response,
                "synthetic-cookie-value",
                new Date(Date.now() + 60000)
            );

            assert.equal(
                captured.name,
                "unwind_expert_refresh"
            );

            assert.equal(
                captured.options.httpOnly,
                true
            );

            assert.equal(
                captured.options.secure,
                true
            );

            assert.equal(
                captured.options.sameSite,
                "none"
            );

            assert.equal(
                captured.options.path,
                "/api/booking/expert/auth"
            );

            clearExpertRefreshCookie(response);

            assert.equal(
                captured.options.secure,
                true
            );

            assert.equal(
                captured.options.httpOnly,
                true
            );

            assert.equal(
                captured.options.path,
                "/api/booking/expert/auth"
            );

        } finally {

            if (originalEnv === undefined) {
                delete process.env.NODE_ENV;
            } else {
                process.env.NODE_ENV = originalEnv;
            }
        }
    }
);


// ============================================
// 62 — CONCURRENT SUSPENSION AND REFRESH
// ============================================

await t.test(
    "62 - Concurrent suspension and refresh remain safe",
    async () => {

        const current = await finalLogin(
            finalPassword
        );

        try {

            const results = await Promise.allSettled([
                refreshExpertSession(
                    current.refreshToken
                ),

                pool.query(
                    `
                    UPDATE users
                    SET account_status = 'suspended'
                    WHERE user_id = $1
                    `,
                    [finalExpert.userId]
                )
            ]);

            assert.equal(
                results[1].status,
                "fulfilled"
            );

            if (results[0].status === "rejected") {
                assert.equal(
                    results[0].reason.statusCode,
                    401
                );
            }

            await assertRevoked(
                current,
                "account_ineligible"
            );

            if (results[0].status === "fulfilled") {

                await expectError(
                    () => refreshExpertSession(
                        results[0].value.refreshToken
                    ),
                    401
                );

                const response = await request(
                    "/me",
                    {
                        token:
                            results[0].value.accessToken
                    }
                );

                assert.equal(response.status, 401);
            }

        } finally {

            await pool.query(
                `
                UPDATE users
                SET account_status = 'active'
                WHERE user_id = $1
                `,
                [finalExpert.userId]
            );
        }

        await assertRevoked(current);
    }
);


// ============================================
// 63 — SENSITIVE EMAIL ERROR SANITIZATION
// ============================================

await t.test(
    "63 - Sensitive provider errors are sanitized",
    async () => {

        simulateEmailFailure = true;

        try {

            await assert.rejects(
                () => sendTransactionalEmail({
                    userId: finalExpert.userId,
                    recipientEmail: finalExpert.email,
                    emailType:
                        "booking_expert_password_reset",
                    subject: "Synthetic test",
                    htmlContent: "<p>Test</p>",
                    textContent: "Test"
                }),
                error => {
                    assert.equal(
                        error.message,
                        "Sensitive transactional email delivery failed"
                    );

                    return true;
                }
            );

            const { rows } = await pool.query(
                `
                SELECT
                    delivery_status,
                    failure_reason
                FROM email_logs
                WHERE user_id = $1
                  AND email_type =
                      'booking_expert_password_reset'
                  AND delivery_status = 'failed'
                `,
                [finalExpert.userId]
            );

            assert.ok(rows.length > 0);

            for (const row of rows) {
                assert.equal(
                    row.failure_reason,
                    "Sensitive transactional email delivery failed"
                );
            }

        } finally {
            simulateEmailFailure = false;
        }
    }
);


// ============================================
// 64 — STRICT REQUEST VALIDATION
// ============================================

await t.test(
    "64 - HTTP login rejects unexpected fields",
    async () => {

        const result = await request("/login", {
            method: "POST",
            body: {
                username: finalExpert.username,
                password: finalPassword,
                role: "admin",
                isListed: true
            }
        });

        assert.equal(result.status, 400);
    }
);


// ============================================
// 65 — LOGIN RATE LIMITING
// Must remain the final HTTP login test.
// ============================================

await t.test(
    "65 - Repeated failed logins are rate limited",
    async () => {

        let rateLimited = false;

        for (let attempt = 0; attempt < 16; attempt++) {

            const result = await request("/login", {
                method: "POST",
                body: {
                    username: finalExpert.username,
                    password: "IncorrectPassword2026!"
                }
            });

            if (result.status === 429) {
                rateLimited = true;
                break;
            }

            assert.equal(result.status, 401);
        }

        assert.equal(
            rateLimited,
            true,
            "Login rate limiter did not activate"
        );
    }
);

t.mock.restoreAll();
        console.log(
            "[COMPLETE] M3 integration testing finished"
        );
    }
);