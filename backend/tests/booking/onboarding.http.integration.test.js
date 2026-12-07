import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import dotenv from "dotenv";

dotenv.config();

const EXPECTED_DB_HOST =
    "ep-lucky-fire-aod5nz60-pooler.c-2.ap-southeast-1.aws.neon.tech";

const enabled =
    process.env.BOOKING_INTEGRATION_TESTS === "true";


test(
    "Booking HTTP integration",
    { skip: !enabled },
    async (t) => {

        // ============================================
        // DATABASE SAFETY GUARD
        // ============================================

        assert.ok(process.env.DATABASE_URL);

        assert.equal(
            new URL(process.env.DATABASE_URL).hostname,
            EXPECTED_DB_HOST
        );

        assert.equal(
            process.env.BOOKING_TEST_DB_HOST,
            EXPECTED_DB_HOST
        );

        assert.notEqual(
            process.env.NODE_ENV,
            "production"
        );


        // ============================================
        // IMPORT APPLICATION MODULES
        // ============================================

        const { default: pool } =
            await import("../../src/config/database.js");

        const { default: brevoClient } =
            await import("../../src/config/brevo.js");

        const { generateAccessToken } =
            await import("../../src/utils/generateTokens.js");

        const { createAdminAccessSession } =
            await import(
                "../../src/services/admin/adminAccess.service.js"
            );

        const {
            createPasswordHash,
            verifyPassword
        } = await import(
            "../../src/services/password.service.js"
        );


        const createdUserIds = [];
        const capturedEmails = [];

        const runId = randomUUID()
            .replaceAll("-", "")
            .slice(0, 12);

        let server;
        let baseUrl;

        const state = {};


        // ============================================
        // CLEANUP
        // ============================================

        t.after(async () => {

            try {

                if (server) {
                    await new Promise((resolve, reject) => {
                        server.close(error => {
                            if (error) reject(error);
                            else resolve();
                        });

                        server.closeAllConnections();
                    });
                }

                if (createdUserIds.length > 0) {

                    const db = await pool.connect();

                    try {

                        await db.query("BEGIN");

                        await db.query(
                            `
                                DELETE FROM admin_audit_logs
                                WHERE admin_id = ANY($1::uuid[])
                                  AND action LIKE 'booking_%'
                            `,
                            [createdUserIds]
                        );

                        await db.query(
                            `
                                DELETE FROM admin_access_sessions
                                WHERE admin_id = ANY($1::uuid[])
                            `,
                            [createdUserIds]
                        );

                        await db.query(
                            `
                                DELETE FROM email_logs
                                WHERE user_id = ANY($1::uuid[])
                            `,
                            [createdUserIds]
                        );

                        await db.query(
                            `
                                DELETE FROM booking_experts
                                WHERE user_id = ANY($1::uuid[])
                            `,
                            [createdUserIds]
                        );

                        const { rowCount } = await db.query(
                            `
                                DELETE FROM users
                                WHERE user_id = ANY($1::uuid[])
                                  AND email LIKE '%@example.invalid'
                            `,
                            [createdUserIds]
                        );

                        assert.equal(
                            rowCount,
                            createdUserIds.length
                        );

                        await db.query("COMMIT");

                        console.log(
                            `[CLEANUP] ${rowCount} HTTP test users removed`
                        );

                    } catch (error) {

                        await db.query("ROLLBACK");
                        throw error;

                    } finally {

                        db.release();
                    }
                }

            } finally {

                t.mock.restoreAll();

                capturedEmails.length = 0;

                await pool.end();
            }
        });


        // ============================================
        // MOCK BREVO TRANSPORT
        // ============================================

        const transactionalEmails =
            brevoClient.transactionalEmails;

        assert.equal(
            typeof transactionalEmails.sendTransacEmail,
            "function"
        );

        assert.equal(
            brevoClient.transactionalEmails,
            transactionalEmails,
            "Brevo client must expose a stable transport instance"
        );

        t.mock.method(
            transactionalEmails,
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

                capturedEmails.push(payload);

                return {
                    messageId: `mock-${randomUUID()}`
                };
            }
        );

        console.log("[SETUP] Brevo transport mocked");


        // ============================================
        // SYNTHETIC USER HELPER
        // ============================================

        const createUser = async (
            label,
            role = "user"
        ) => {

            const username =
                `http_${label}_${runId}`;

            const email =
                `${username}@example.invalid`;

            const passwordHash =
                await createPasswordHash(
                    "SyntheticAccount2026!"
                );

            const { rows } = await pool.query(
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
                        $1,
                        $2,
                        $3,
                        $4,
                        'active',
                        TRUE
                    )
                    RETURNING
                        user_id,
                        email,
                        username,
                        role
                `,
                [
                    email,
                    username,
                    passwordHash,
                    role
                ]
            );

            createdUserIds.push(rows[0].user_id);

            return rows[0];
        };


        // ============================================
        // HTTP REQUEST HELPER
        // ============================================

        const request = async (
            path,
            {
                token = null,
                cookie = null,
                body = {}
            } = {}
        ) => {

            const headers = {
                "Content-Type": "application/json"
            };

            if (token) {
                headers.Authorization =
                    `Bearer ${token}`;
            }

            if (cookie) {
                headers.Cookie =
                    `admin_access_token=${cookie}`;
            }

            const response = await fetch(
                `${baseUrl}${path}`,
                {
                    method: "POST",
                    headers,
                    body: JSON.stringify(body),
                    signal: AbortSignal.timeout(15000)
                }
            );

            return {
                status: response.status,
                headers: response.headers,
                data: await response.json()
            };
        };


        const adminRequest = (
            path,
            body = {}
        ) => request(path, {
            token: state.adminToken,
            cookie: state.adminCookie,
            body
        });


        const latestEmail = (email) => {

            const result = capturedEmails
                .filter(item =>
                    item.to.some(
                        recipient =>
                            recipient.email === email
                    )
                )
                .at(-1);

            assert.ok(
                result,
                "Expected mock email was not captured"
            );

            return result;
        };


        const extractOTP = (email) => {

            const content =
                latestEmail(email).textContent;

            const match =
                content.match(/\b\d{6}\b/);

            assert.ok(match, "OTP not found");

            return match[0];
        };


        const extractSetupToken = (email) => {

            const content =
                latestEmail(email).textContent;

            const match =
                content.match(
                    /#token=([A-Za-z0-9_-]{43})/
                );

            assert.ok(
                match,
                "Setup token not found"
            );

            return match[1];
        };


        // ============================================
        // CREATE TEST FIXTURES
        // ============================================

        state.admin = await createUser(
            "admin",
            "admin"
        );

        state.member = await createUser("member");

        state.candidate = await createUser("expert");

        state.adminToken =
            generateAccessToken(state.admin);

        state.memberToken =
            generateAccessToken(state.member);

        const session =
            await createAdminAccessSession({
                adminId: state.admin.user_id,
                ipAddress: "127.0.0.1",
                userAgent: "Booking HTTP Integration"
            });

        state.adminCookie = session.token;


        // ============================================
        // START ISOLATED HTTP SERVER
        // ============================================

        const { default: app } =
            await import("../../src/app.js");

        await new Promise((resolve, reject) => {

            server = app.listen(
                0,
                "127.0.0.1",
                resolve
            );

            server.once("error", reject);
        });

        baseUrl =
            `http://127.0.0.1:${server.address().port}`;

        console.log(
            "[SETUP] Isolated HTTP server started"
        );


        // ============================================
        // AUTHENTICATION AND AUTHORIZATION
        // ============================================

        const invitePath =
            "/api/admin/booking/experts/invite";

        const verifyPath =
            "/api/booking/expert/verify-invitation";

        const setupPath =
            "/api/booking/expert/setup-password";


        await t.test(
            "01 - Missing JWT rejected",
            async () => {

                const result =
                    await request(invitePath);

                assert.equal(result.status, 401);
            }
        );


        await t.test(
            "02 - Invalid JWT rejected",
            async () => {

                const result = await request(
                    invitePath,
                    { token: "invalid-token" }
                );

                assert.equal(result.status, 401);
            }
        );


        await t.test(
            "03 - Regular member cannot invite experts",
            async () => {

                const result = await request(
                    invitePath,
                    {
                        token: state.memberToken,
                        cookie: state.adminCookie
                    }
                );

                assert.equal(result.status, 403);
            }
        );


        await t.test(
            "04 - Admin without access cookie rejected",
            async () => {

                const result = await request(
                    invitePath,
                    { token: state.adminToken }
                );

                assert.equal(result.status, 401);
            }
        );


        await t.test(
            "05 - Invalid admin cookie rejected",
            async () => {

                const result = await request(
                    invitePath,
                    {
                        token: state.adminToken,
                        cookie: "invalid-cookie"
                    }
                );

                assert.equal(result.status, 401);
            }
        );


        await t.test(
            "06 - Authenticated admin validation works",
            async () => {

                const result =
                    await adminRequest(invitePath);

                assert.equal(result.status, 400);
                assert.equal(capturedEmails.length, 0);
            }
        );


        // ============================================
        // INVITATION WORKFLOW
        // ============================================

        await t.test(
            "07 - Admin successfully invites expert",
            async () => {

                const result = await adminRequest(
                    invitePath,
                    {
                        email: state.candidate.email,
                        displayName: "HTTP Test Expert"
                    }
                );

                assert.equal(result.status, 201);
                assert.equal(result.data.success, true);
                assert.equal(
                    result.data.data.emailSent,
                    true
                );

                state.expertId =
                    result.data.data.expertId;

                state.invitationId =
                    result.data.data.invitationId;

                assert.ok(state.expertId);
                assert.ok(state.invitationId);

                assert.equal(
                    capturedEmails.length,
                    1
                );

                state.otp = extractOTP(
                    state.candidate.email
                );
            }
        );


        await t.test(
            "08 - Duplicate expert invitation rejected",
            async () => {

                const result = await adminRequest(
                    invitePath,
                    {
                        email: state.candidate.email
                    }
                );

                assert.equal(result.status, 409);
                assert.equal(capturedEmails.length, 1);
            }
        );


        await t.test(
            "09 - Invalid expert ID rejected",
            async () => {

                const result = await adminRequest(
                    "/api/admin/booking/experts/invalid/resend-invitation"
                );

                assert.equal(result.status, 400);
            }
        );


        await t.test(
            "10 - Immediate invitation resend blocked",
            async () => {

                const result = await adminRequest(
                    `/api/admin/booking/experts/${state.expertId}/resend-invitation`
                );

                assert.equal(result.status, 429);
            }
        );


        // ============================================
        // OTP VERIFICATION
        // ============================================

        await t.test(
            "11 - Invalid OTP format rejected",
            async () => {

                const result = await request(
                    verifyPath,
                    {
                        body: {
                            invitationId:
                                state.invitationId,
                            otp: "abc"
                        }
                    }
                );

                assert.equal(result.status, 400);
            }
        );


        await t.test(
            "12 - Incorrect OTP rejected",
            async () => {

                const wrongOTP =
                    state.otp === "111111"
                        ? "222222"
                        : "111111";

                const result = await request(
                    verifyPath,
                    {
                        body: {
                            invitationId:
                                state.invitationId,
                            otp: wrongOTP
                        }
                    }
                );

                assert.equal(result.status, 400);
            }
        );


        await t.test(
            "13 - Valid OTP verifies expert over HTTP",
            async () => {

                const result = await request(
                    verifyPath,
                    {
                        body: {
                            invitationId:
                                state.invitationId,
                            otp: state.otp
                        }
                    }
                );

                assert.equal(result.status, 200);

                assert.equal(
                    result.data.data.verified,
                    true
                );

                assert.equal(
                    result.data.data.emailSent,
                    true
                );

                assert.equal(
                    result.data.data.onboardingStatus,
                    "otp_verified"
                );

                assert.equal(
                    result.headers.get("cache-control"),
                    "no-store"
                );

                state.setupToken = extractSetupToken(
                    state.candidate.email
                );
            }
        );


        await t.test(
            "14 - Verified OTP cannot be reused",
            async () => {

                const result = await request(
                    verifyPath,
                    {
                        body: {
                            invitationId:
                                state.invitationId,
                            otp: state.otp
                        }
                    }
                );

                assert.ok(
                    [400, 409].includes(result.status)
                );
            }
        );


        // ============================================
        // PASSWORD SETUP
        // ============================================

        await t.test(
            "15 - Weak password rejected",
            async () => {

                const result = await request(
                    setupPath,
                    {
                        body: {
                            setupToken: state.setupToken,
                            password: "weak",
                            confirmPassword: "weak"
                        }
                    }
                );

                assert.equal(result.status, 400);
            }
        );


        await t.test(
            "16 - Admin can resend setup email",
            async () => {

                await pool.query(
                    `
                        UPDATE booking_expert_auth_challenges
                        SET created_at =
                            clock_timestamp()
                            - INTERVAL '2 minutes'
                        WHERE expert_id = $1
                          AND challenge_type = 'password_setup'
                    `,
                    [state.expertId]
                );

                const result = await adminRequest(
                    `/api/admin/booking/experts/${state.expertId}/resend-setup`
                );

                assert.equal(result.status, 200);

                assert.equal(
                    result.data.data.emailSent,
                    true
                );

                state.oldSetupToken =
                    state.setupToken;

                state.setupToken =
                    extractSetupToken(
                        state.candidate.email
                    );

                assert.notEqual(
                    state.oldSetupToken,
                    state.setupToken
                );
            }
        );


        await t.test(
            "17 - Replaced setup token rejected",
            async () => {

                const result = await request(
                    setupPath,
                    {
                        body: {
                            setupToken:
                                state.oldSetupToken,
                            password:
                                "ExpertPassword2026!",
                            confirmPassword:
                                "ExpertPassword2026!"
                        }
                    }
                );

                assert.ok(
                    [400, 409].includes(result.status)
                );
            }
        );


        await t.test(
            "18 - Expert account activated over HTTP",
            async () => {

                const result = await request(
                    setupPath,
                    {
                        body: {
                            setupToken:
                                state.setupToken,
                            password:
                                "ExpertPassword2026!",
                            confirmPassword:
                                "ExpertPassword2026!"
                        }
                    }
                );

                assert.equal(result.status, 200);

                assert.equal(
                    result.data.data.onboardingStatus,
                    "active"
                );

                assert.equal(
                    result.data.data.isListed,
                    false
                );

                assert.ok(
                    result.data.data.expertUsername
                );

                assert.equal(
                    result.data.data.setupToken,
                    undefined
                );

                const { rows } = await pool.query(
                    `
                        SELECT expert_password_hash
                        FROM booking_experts
                        WHERE expert_id = $1
                    `,
                    [state.expertId]
                );

                assert.equal(
                    await verifyPassword(
                        "ExpertPassword2026!",
                        rows[0].expert_password_hash
                    ),
                    true
                );
            }
        );


        await t.test(
            "19 - Consumed setup token cannot be reused",
            async () => {

                const result = await request(
                    setupPath,
                    {
                        body: {
                            setupToken:
                                state.setupToken,
                            password:
                                "ExpertPassword2026!",
                            confirmPassword:
                                "ExpertPassword2026!"
                        }
                    }
                );

                assert.ok(
                    [400, 409].includes(result.status)
                );
            }
        );


        // ============================================
        // INVITATION REVOCATION
        // ============================================

        await t.test(
            "20 - Admin can revoke pending invitation",
            async () => {

                const invited = await adminRequest(
                    invitePath,
                    {
                        email: state.member.email
                    }
                );

                assert.equal(invited.status, 201);

                state.revokedInvitationId =
                    invited.data.data.invitationId;

                state.revokedOTP =
                    extractOTP(state.member.email);

                const result = await adminRequest(
                    `/api/admin/booking/invitations/${state.revokedInvitationId}/revoke`
                );

                assert.equal(result.status, 200);

                assert.equal(
                    result.data.data.revoked,
                    true
                );
            }
        );


        await t.test(
            "21 - Repeated revocation rejected",
            async () => {

                const result = await adminRequest(
                    `/api/admin/booking/invitations/${state.revokedInvitationId}/revoke`
                );

                assert.equal(result.status, 409);
            }
        );


        await t.test(
            "22 - Revoked invitation OTP rejected",
            async () => {

                const result = await request(
                    verifyPath,
                    {
                        body: {
                            invitationId:
                                state.revokedInvitationId,
                            otp: state.revokedOTP
                        }
                    }
                );

                assert.ok(
                    [400, 409].includes(result.status)
                );
            }
        );


        // ============================================
        // AUDIT AND EMAIL LOG VERIFICATION
        // ============================================

        await t.test(
            "23 - HTTP admin actions persisted in audit logs",
            async () => {

                const { rows } = await pool.query(
                    `
                        SELECT
                            action,
                            COUNT(*)::integer AS count
                        FROM admin_audit_logs
                        WHERE admin_id = $1
                        GROUP BY action
                    `,
                    [state.admin.user_id]
                );

                const counts = Object.fromEntries(
                    rows.map(row => [
                        row.action,
                        row.count
                    ])
                );

                assert.equal(
                    counts.booking_expert_invited,
                    2
                );

                assert.equal(
                    counts.booking_setup_email_resent,
                    1
                );

                assert.equal(
                    counts.booking_invitation_revoked,
                    1
                );
            }
        );


        await t.test(
            "24 - Booking email logs persisted correctly",
            async () => {

                const { rows } = await pool.query(
                    `
                        SELECT
                            email_type,
                            delivery_status
                        FROM email_logs
                        WHERE user_id = ANY($1::uuid[])
                          AND email_type IN (
                              'booking_expert_invitation',
                              'booking_expert_account_setup'
                          )
                    `,
                    [createdUserIds]
                );

                assert.equal(rows.length, 4);

                for (const row of rows) {

                    assert.equal(
                        row.delivery_status,
                        "sent"
                    );
                }

                assert.equal(
                    capturedEmails.length,
                    4
                );
            }
        );


        console.log(
            "[COMPLETE] Booking HTTP integration finished"
        );
    }
);