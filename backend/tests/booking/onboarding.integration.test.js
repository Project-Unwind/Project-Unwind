
import assert from "node:assert/strict";

import {
    test,
    before,
    after
} from "node:test";

import {
    randomUUID
} from "node:crypto";

import pool from "../../src/config/database.js";

import {
    inviteExpert,
    resendExpertInvitation,
    verifyExpertInvitation,
    resendExpertAccountSetup,
    revokeExpertInvitation,
    setupExpertPassword
} from "../../src/services/booking/onboarding.service.js";

import {
    findExpertById,
    findExpertByUserId
} from "../../src/models/booking/expert.model.js";

import {
    findInvitationById
} from "../../src/models/booking/invitation.model.js";

import {
    verifyBookingOtp,
    hashPasswordSetupToken
} from "../../src/utils/booking/otp.util.js";

import {
    createPasswordHash,
    verifyPassword
} from "../../src/services/password.service.js";


// ============================================
// DATABASE SAFETY GUARD
// ============================================

const assertSafeEnvironment = () => {
    assert.equal(
        process.env.BOOKING_INTEGRATION_TESTS,
        "true",
        "Integration tests are not enabled"
    );

    assert.ok(
        process.env.BOOKING_TEST_DB_HOST,
        "BOOKING_TEST_DB_HOST is missing"
    );

    const databaseUrl = new URL(
        process.env.DATABASE_URL
    );

    assert.equal(
        databaseUrl.hostname,
        process.env.BOOKING_TEST_DB_HOST,
        "Database hostname mismatch. Tests aborted."
    );
    assert.equal(
    databaseUrl.hostname,
    "ep-lucky-fire-aod5nz60-pooler.c-2.ap-southeast-1.aws.neon.tech",
    "Only the dedicated booking development database is allowed"
);
};


// ============================================
// TEST STATE
// ============================================

const runId = randomUUID()
    .replaceAll("-", "")
    .slice(0, 12);

const createdUserIds = [];

const capturedEmails = {
    invitations: [],
    accountSetups: []
};

const state = {
    admin: null,
    eligibleUser: null,
    unverifiedUser: null,
    suspendedUser: null,
    expertId: null,
    invitationId: null,
    originalPasswordHash: null
};


// ============================================
// MOCK EMAIL DELIVERY
// ============================================

const sendInvitation = async (payload) => {
    assert.ok(
        payload.recipientEmail.endsWith(
            "@example.invalid"
        ),
        "Unexpected test email recipient"
    );

    capturedEmails.invitations.push({
        ...payload
    });

    return {
        success: true,
        messageId: `mock-${randomUUID()}`
    };
};

const sendSetup = async (payload) => {
    assert.ok(
        payload.recipientEmail.endsWith(
            "@example.invalid"
        ),
        "Unexpected test email recipient"
    );

    capturedEmails.accountSetups.push({
        ...payload
    });

    return {
        success: true,
        messageId: `mock-${randomUUID()}`
    };
};

const emailDependencies = {
    sendInvitation,
    sendSetup
};


// ============================================
// CREATE SYNTHETIC TEST USER
// ============================================

const createTestUser = async ({
    label,
    role = "user",
    accountStatus = "active",
    emailVerified = true
}) => {
    const username = `bt_${label}_${runId}`;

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
                email_verified,
                auth_provider
            )
            VALUES (
                $1, $2, $3, $4,
                $5, $6, 'local'
            )
            RETURNING
                user_id,
                email,
                username,
                role,
                account_status,
                email_verified
        `,
        [
            email,
            username,
            passwordHash,
            role,
            accountStatus,
            emailVerified
        ]
    );

    const user = rows[0];

    createdUserIds.push(user.user_id);

    return user;
};


// ============================================
// EXPECTED DATABASE OBJECTS
// ============================================

const expectedTables = [
    "booking_experts",
    "booking_requests",
    "booking_status_events",
    "booking_policy_acceptances",
    "booking_expert_invitations",
    "booking_expert_auth_sessions",
    "booking_expert_passkeys",
    "booking_expert_auth_challenges",
    "booking_quotations",
    "booking_payments",
    "booking_cancellations",
    "booking_refunds",
    "booking_expert_settlements",
    "booking_expert_availability",
    "booking_expert_unavailability",
    "booking_reschedule_requests"
];

const expectedViews = [
    "booking_financial_summary",
    "booking_monthly_revenue"
];


// ============================================
// BEFORE TESTS
// ============================================

before(async () => {
    assertSafeEnvironment();

    await pool.query("SELECT 1");

    const { rows } = await pool.query(`
        SELECT table_name, table_type
        FROM information_schema.tables
        WHERE table_schema = 'public'
          AND table_name LIKE 'booking_%'
    `);

    const objects = new Map(
        rows.map(row => [
            row.table_name,
            row.table_type
        ])
    );

    for (const table of expectedTables) {
        assert.equal(
            objects.get(table),
            "BASE TABLE",
            `Missing table: ${table}`
        );
    }

    for (const view of expectedViews) {
        assert.equal(
            objects.get(view),
            "VIEW",
            `Missing view: ${view}`
        );
    }

    console.log(
        "[SETUP] All 18 database objects verified"
    );

    state.admin = await createTestUser({
        label: "admin",
        role: "admin"
    });

    state.eligibleUser = await createTestUser({
        label: "eligible"
    });

    state.unverifiedUser = await createTestUser({
        label: "unverified",
        emailVerified: false
    });

    state.suspendedUser = await createTestUser({
        label: "suspended",
        accountStatus: "suspended"
    });

    const { rows: passwordRows } =
        await pool.query(
            `
                SELECT password_hash
                FROM users
                WHERE user_id = $1
            `,
            [state.eligibleUser.user_id]
        );

    state.originalPasswordHash =
        passwordRows[0].password_hash;

    console.log(
        "[SETUP] Four synthetic users created"
    );

    console.log(
        "[SETUP] Real email delivery disabled by mocks"
    );
});


// ============================================
// AFTER TESTS — CLEANUP
// ============================================

after(async () => {
    try {
        if (createdUserIds.length === 0) {
            return;
        }

        assertSafeEnvironment();

        const db = await pool.connect();

        try {
            await db.query("BEGIN");

            // Delete synthetic booking audit records.

            await db.query(
                `
                    DELETE FROM admin_audit_logs
                    WHERE admin_id = ANY($1::uuid[])
                      AND action IN (
                          'booking_expert_invited',
                          'booking_invitation_resent',
                          'booking_invitation_revoked',
                          'booking_setup_email_resent',
                          'booking_onboarding_restarted'
                      )
                `,
                [createdUserIds]
            );

            // Delete only experts belonging to
            // users created by this test run.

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
                createdUserIds.length,
                "Synthetic user cleanup incomplete"
            );

            await db.query("COMMIT");

            console.log(
                `[CLEANUP] ${rowCount} synthetic users removed`
            );

        } catch (error) {
            await db.query("ROLLBACK");
            throw error;

        } finally {
            db.release();
        }

    } finally {
        capturedEmails.invitations.length = 0;
        capturedEmails.accountSetups.length = 0;

        await pool.end();
    }
});


// ============================================
// BATCH 1 — INTEGRATION TESTS
// ============================================

test(
   "Booking onboarding integration — Batch 1, 2, 3 & 4",
    async (t) => {

        // TEST 1

        await t.test(
            "Development database safety guard",
            () => {
                assert.doesNotThrow(
                    assertSafeEnvironment
                );
            }
        );


        // TEST 2

        await t.test(
            "PostgreSQL connection is operational",
            async () => {
                const { rows } = await pool.query(
                    "SELECT 1 AS connected"
                );

                assert.equal(
                    rows[0].connected,
                    1
                );
            }
        );


        // TEST 3

        await t.test(
            "All 16 booking tables exist",
            async () => {
                const { rows } = await pool.query(`
                    SELECT table_name
                    FROM information_schema.tables
                    WHERE table_schema = 'public'
                      AND table_type = 'BASE TABLE'
                      AND table_name LIKE 'booking_%'
                `);

                const names = rows.map(
                    row => row.table_name
                );

                for (const table of expectedTables) {
                    assert.ok(names.includes(table));
                }
            }
        );


        // TEST 4

        await t.test(
            "Both financial views exist",
            async () => {
                const { rows } = await pool.query(`
                    SELECT table_name
                    FROM information_schema.views
                    WHERE table_schema = 'public'
                `);

                const names = rows.map(
                    row => row.table_name
                );

                for (const view of expectedViews) {
                    assert.ok(names.includes(view));
                }
            }
        );


        // TEST 5

        await t.test(
            "Synthetic users persisted correctly",
            async () => {
                const { rows } = await pool.query(
                    `
                        SELECT COUNT(*)::INTEGER AS count
                        FROM users
                        WHERE user_id = ANY($1::uuid[])
                    `,
                    [createdUserIds]
                );

                assert.equal(rows[0].count, 4);
            }
        );


        // TEST 6

        await t.test(
            "Non-member cannot become an expert",
            async () => {
                await assert.rejects(
                    () => inviteExpert({
                        adminUserId: state.admin.user_id,
                        email:
                            `missing_${runId}@example.invalid`,
                        displayName: "Missing User"
                    }, emailDependencies),

                    error => error.statusCode === 404
                );
            }
        );


        // TEST 7

        await t.test(
            "Unverified user cannot become an expert",
            async () => {
                await assert.rejects(
                    () => inviteExpert({
                        adminUserId: state.admin.user_id,
                        email: state.unverifiedUser.email,
                        displayName: "Unverified User"
                    }, emailDependencies),

                    error => error.statusCode === 403
                );
            }
        );


        // TEST 8

        await t.test(
            "Suspended user cannot become an expert",
            async () => {
                await assert.rejects(
                    () => inviteExpert({
                        adminUserId: state.admin.user_id,
                        email: state.suspendedUser.email,
                        displayName: "Suspended User"
                    }, emailDependencies),

                    error => error.statusCode === 403
                );
            }
        );


        // TEST 9

        await t.test(
            "Rejected invitations send no emails",
            () => {
                assert.equal(
                    capturedEmails.invitations.length,
                    0
                );
            }
        );


        // TEST 10

        await t.test(
            "Eligible member can receive expert invitation",
            async () => {
                const result = await inviteExpert({
                    adminUserId: state.admin.user_id,
                    email: state.eligibleUser.email,
                    displayName: "Integration Expert",
                    specialization: "Wellness Education",
                    bio: "Synthetic integration test account"
                }, emailDependencies);

                assert.ok(result.expertId);
                assert.ok(result.invitationId);

                state.expertId = result.expertId;
                state.invitationId = result.invitationId;

                assert.equal(
                    result.onboardingStatus,
                    "invited"
                );

                assert.equal(
                    result.emailSent,
                    true
                );

                assert.equal(
                    Object.hasOwn(result, "otp"),
                    false
                );
            }
        );


        // TEST 11

        await t.test(
            "Expert record persisted correctly",
            async () => {
                const expert = await findExpertById(
                    state.expertId
                );

                assert.ok(expert);

                assert.equal(
                    expert.user_id,
                    state.eligibleUser.user_id
                );

                assert.equal(
                    expert.onboarding_status,
                    "invited"
                );

                assert.equal(
                    expert.expert_username,
                    null
                );

                assert.equal(
                    expert.is_listed,
                    false
                );
            }
        );


        // TEST 12

        await t.test(
            "Expert is linked to existing Unwind account",
            async () => {
                const expert =
                    await findExpertByUserId(
                        state.eligibleUser.user_id
                    );

                assert.equal(
                    expert.expert_id,
                    state.expertId
                );
            }
        );


        // TEST 13

        await t.test(
            "Invitation persisted with correct defaults",
            async () => {
                const invitation =
                    await findInvitationById(
                        state.invitationId
                    );

                assert.ok(invitation);

                assert.equal(
                    invitation.expert_id,
                    state.expertId
                );

                assert.equal(
                    invitation.invited_by,
                    state.admin.user_id
                );

                assert.equal(
                    invitation.status,
                    "pending"
                );

                assert.equal(
                    invitation.attempt_count,
                    0
                );

                assert.equal(
                    invitation.max_attempts,
                    5
                );
            }
        );


        // TEST 14

        await t.test(
            "Mock invitation email captured correctly",
            () => {
                assert.equal(
                    capturedEmails.invitations.length,
                    1
                );

                const email =
                    capturedEmails.invitations[0];

                assert.equal(
                    email.recipientEmail,
                    state.eligibleUser.email
                );

                assert.equal(
                    email.invitationId,
                    state.invitationId
                );

                assert.match(
                    email.otp,
                    /^\d{6}$/
                );
            }
        );


        // TEST 15

        await t.test(
            "OTP stored as cryptographic hash",
            async () => {
                const { rows } = await pool.query(
                    `
                        SELECT otp_hash
                        FROM booking_expert_invitations
                        WHERE invitation_id = $1
                    `,
                    [state.invitationId]
                );

                const storedHash =
                    rows[0].otp_hash;

                const otp =
                    capturedEmails.invitations[0].otp;

                assert.ok(storedHash !== otp);

                assert.equal(
                    verifyBookingOtp(
                        otp,
                        storedHash,
                        state.expertId
                    ),
                    true
                );
            }
        );


        // TEST 16

       
               // TEST 16

        await t.test(
            "Invitation expires exactly in 10 minutes",
            async () => {
                const { rows } = await pool.query(
                    `
                        SELECT
                            created_at,
                            expires_at,
                            EXTRACT(
                                EPOCH FROM (
                                    expires_at - created_at
                                )
                            ) AS duration
                        FROM booking_expert_invitations
                        WHERE invitation_id = $1
                    `,
                    [state.invitationId]
                );

                const record = rows[0];

                const duration =
                    Number(record.duration);

                console.log(
                    "[OTP] Created:",
                    record.created_at.toISOString()
                );

                console.log(
                    "[OTP] Expires:",
                    record.expires_at.toISOString()
                );

                console.log(
                    "[OTP] Validity:",
                    duration,
                    "seconds"
                );

                assert.equal(
                    duration,
                    600,
                    "OTP validity must be exactly 600 seconds"
                );
            }
        );

        // TEST 17

        await t.test(
            "Duplicate expert invitation rejected",
            async () => {
                await assert.rejects(
                    () => inviteExpert({
                        adminUserId: state.admin.user_id,
                        email: state.eligibleUser.email,
                        displayName: "Duplicate Expert"
                    }, emailDependencies),

                    error => error.statusCode === 409
                );
            }
        );


        // TEST 18

        await t.test(
            "Duplicate request creates no additional expert",
            async () => {
                const { rows } = await pool.query(
                    `
                        SELECT COUNT(*)::INTEGER AS count
                        FROM booking_experts
                        WHERE user_id = $1
                    `,
                    [state.eligibleUser.user_id]
                );

                assert.equal(rows[0].count, 1);

                assert.equal(
                    capturedEmails.invitations.length,
                    1
                );
            }
        );


        // TEST 19

        await t.test(
            "Incorrect OTP rejected",
            async () => {
                const correctOtp =
                    capturedEmails.invitations[0].otp;

                const incorrectOtp =
                    correctOtp === "000000"
                        ? "111111"
                        : "000000";

                await assert.rejects(
                    () => verifyExpertInvitation({
                        invitationId: state.invitationId,
                        otp: incorrectOtp
                    }, emailDependencies),

                    error => error.statusCode === 400
                );
            }
        );


        // TEST 20

        await t.test(
            "Failed OTP attempt committed to database",
            async () => {
                const invitation =
                    await findInvitationById(
                        state.invitationId
                    );

                assert.equal(
                    invitation.attempt_count,
                    1
                );

                assert.equal(
                    invitation.status,
                    "pending"
                );

                assert.equal(
                    capturedEmails.accountSetups.length,
                    0
                );
            }
        );

// ============================================
// BATCH 2 — OTP LIFECYCLE AND VERIFICATION
// ============================================


// TEST 21

await t.test(
    "Immediate invitation resend is blocked",
    async () => {
        await assert.rejects(
            () => resendExpertInvitation({
                adminUserId: state.admin.user_id,
                expertId: state.expertId
            }, emailDependencies),

            error => error.statusCode === 429
        );

        assert.equal(
            capturedEmails.invitations.length,
            1
        );
    }
);


// TEST 22

await t.test(
    "Maximum OTP attempts are enforced",
    async () => {
        const correctOtp =
            capturedEmails.invitations[0].otp;

        const incorrectOtp =
            correctOtp === "000000"
                ? "111111"
                : "000000";

        // Test 19 already recorded one failure.

        for (
            let attempt = 2;
            attempt <= 5;
            attempt++
        ) {
            await assert.rejects(
                () => verifyExpertInvitation({
                    invitationId: state.invitationId,
                    otp: incorrectOtp
                }, emailDependencies),

                error =>
                    error.statusCode ===
                    (attempt === 5 ? 429 : 400)
            );

            const invitation =
                await findInvitationById(
                    state.invitationId
                );

            assert.equal(
                invitation.attempt_count,
                attempt
            );
        }
    }
);


// TEST 23

await t.test(
    "Invitation revoked after five failed attempts",
    async () => {
        const invitation =
            await findInvitationById(
                state.invitationId
            );

        assert.equal(
            invitation.status,
            "revoked"
        );

        assert.equal(
            invitation.attempt_count,
            5
        );

        const expert =
            await findExpertById(
                state.expertId
            );

        assert.equal(
            expert.onboarding_status,
            "invited"
        );

        assert.equal(
            expert.expert_username,
            null
        );
    }
);


// TEST 24

await t.test(
    "Correct OTP rejected after invitation revocation",
    async () => {
        const correctOtp =
            capturedEmails.invitations[0].otp;

        await assert.rejects(
            () => verifyExpertInvitation({
                invitationId: state.invitationId,
                otp: correctOtp
            }, emailDependencies),

            error => error.statusCode === 429
        );

        assert.equal(
            capturedEmails.accountSetups.length,
            0
        );
    }
);


// TEST 25

await t.test(
    "Invitation can be resent after cooldown",
    async () => {
        state.originalInvitationId =
            state.invitationId;

        // Simulate elapsed cooldown without
        // waiting for 60 real seconds.

        const { rowCount } = await pool.query(
            `
                UPDATE booking_expert_invitations
                SET created_at =
                    clock_timestamp()
                    - INTERVAL '61 seconds'
                WHERE invitation_id = $1
                  AND expert_id = $2
            `,
            [
                state.invitationId,
                state.expertId
            ]
        );

        assert.equal(rowCount, 1);

        const result =
            await resendExpertInvitation({
                adminUserId: state.admin.user_id,
                expertId: state.expertId
            }, emailDependencies);

        assert.ok(result.invitationId);

        assert.notEqual(
            result.invitationId,
            state.originalInvitationId
        );

        assert.equal(
            result.emailSent,
            true
        );

        state.invitationId =
            result.invitationId;

        assert.equal(
            capturedEmails.invitations.length,
            2
        );
    }
);


// TEST 26

await t.test(
    "Resent invitation has fresh attempts and expiry",
    async () => {
        const invitation =
            await findInvitationById(
                state.invitationId
            );

        assert.equal(
            invitation.status,
            "pending"
        );

        assert.equal(
            invitation.attempt_count,
            0
        );

        assert.equal(
            invitation.max_attempts,
            5
        );

        const { rows } = await pool.query(
            `
                SELECT EXTRACT(
                    EPOCH FROM (
                        expires_at - created_at
                    )
                ) AS duration
                FROM booking_expert_invitations
                WHERE invitation_id = $1
            `,
            [state.invitationId]
        );

        assert.equal(
            Number(rows[0].duration),
            600
        );
    }
);


// TEST 27

await t.test(
    "Previous invitation remains invalid after resend",
    async () => {
        const oldInvitation =
            await findInvitationById(
                state.originalInvitationId
            );

        assert.equal(
            oldInvitation.status,
            "revoked"
        );

        await assert.rejects(
            () => verifyExpertInvitation({
                invitationId:
                    state.originalInvitationId,

                otp:
                    capturedEmails.invitations[0].otp

            }, emailDependencies),

            error => error.statusCode === 429
        );

        const { rows } = await pool.query(
            `
                SELECT COUNT(*)::INTEGER AS count
                FROM booking_expert_invitations
                WHERE expert_id = $1
                  AND status = 'pending'
            `,
            [state.expertId]
        );

        assert.equal(rows[0].count, 1);
    }
);


// TEST 28

await t.test(
    "Expired OTP cannot be verified",
    async () => {
        state.expiredInvitationId =
            state.invitationId;

        // Simulate expiration while preserving
        // the expires_at > created_at constraint.

        const { rowCount } = await pool.query(
            `
                WITH test_clock AS MATERIALIZED (
                    SELECT
                        clock_timestamp() AS current_time
                )

                UPDATE booking_expert_invitations
                SET
                    created_at =
                        test_clock.current_time
                        - INTERVAL '601 seconds',

                    expires_at =
                        test_clock.current_time
                        - INTERVAL '1 second'

                FROM test_clock

                WHERE invitation_id = $1
                  AND expert_id = $2
            `,
            [
                state.invitationId,
                state.expertId
            ]
        );

        assert.equal(rowCount, 1);

        const correctOtp =
            capturedEmails.invitations[1].otp;

        await assert.rejects(
            () => verifyExpertInvitation({
                invitationId: state.invitationId,
                otp: correctOtp
            }, emailDependencies),

            error => error.statusCode === 400
        );
    }
);


// TEST 29

await t.test(
    "Expired invitation status persisted",
    async () => {
        const invitation =
            await findInvitationById(
                state.expiredInvitationId
            );

        assert.equal(
            invitation.status,
            "expired"
        );

        assert.equal(
            invitation.attempt_count,
            0
        );

        assert.equal(
            capturedEmails.accountSetups.length,
            0
        );
    }
);


// TEST 30

await t.test(
    "New invitation issued after expiration",
    async () => {
        const result =
            await resendExpertInvitation({
                adminUserId: state.admin.user_id,
                expertId: state.expertId
            }, emailDependencies);

        assert.notEqual(
            result.invitationId,
            state.expiredInvitationId
        );

        assert.equal(
            result.emailSent,
            true
        );

        state.invitationId =
            result.invitationId;

        assert.equal(
            capturedEmails.invitations.length,
            3
        );

        const invitation =
            await findInvitationById(
                state.invitationId
            );

        assert.equal(
            invitation.status,
            "pending"
        );
    }
);


// TEST 31

await t.test(
    "Valid OTP successfully verifies expert",
    async () => {
        const correctOtp =
            capturedEmails.invitations[2].otp;

        const result =
            await verifyExpertInvitation({
                invitationId: state.invitationId,
                otp: correctOtp
            }, emailDependencies);

        assert.equal(
            result.verified,
            true
        );

        assert.equal(
            result.onboardingStatus,
            "otp_verified"
        );

        assert.equal(
            result.emailSent,
            true
        );

        assert.equal(
            Object.hasOwn(result, "setupToken"),
            false
        );

        assert.equal(
            Object.hasOwn(result, "otp"),
            false
        );
    }
);


// TEST 32

await t.test(
    "Unique expert username assigned",
    async () => {
        const expert =
            await findExpertById(
                state.expertId
            );

        assert.ok(
            expert.expert_username
        );

        assert.match(
            expert.expert_username,
            /^integration_[A-Z]{3}$/
        );

        state.expertUsername =
            expert.expert_username;

        const { rows } = await pool.query(
            `
                SELECT COUNT(*)::INTEGER AS count
                FROM booking_experts
                WHERE LOWER(expert_username)
                    = LOWER($1)
            `,
            [state.expertUsername]
        );

        assert.equal(rows[0].count, 1);

        console.log(
            "[EXPERT] Synthetic username assigned:",
            state.expertUsername
        );
    }
);


// TEST 33

await t.test(
    "Expert transitions to otp_verified state",
    async () => {
        const expert =
            await findExpertById(
                state.expertId
            );

        assert.equal(
            expert.onboarding_status,
            "otp_verified"
        );

        assert.equal(
            expert.is_listed,
            false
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
            rows[0].expert_password_hash,
            null
        );
    }
);


// TEST 34

await t.test(
    "Successful invitation verification persisted",
    async () => {
        const invitation =
            await findInvitationById(
                state.invitationId
            );

        assert.equal(
            invitation.status,
            "verified"
        );

        assert.ok(
            invitation.verified_at
        );

        assert.equal(
            invitation.attempt_count,
            0
        );

        assert.ok(
            new Date(
                invitation.verified_at
            ).getTime()
            <
            new Date(
                invitation.expires_at
            ).getTime()
        );
    }
);


// TEST 35

await t.test(
    "Password setup email generated correctly",
    () => {
        assert.equal(
            capturedEmails.accountSetups.length,
            1
        );

        const email =
            capturedEmails.accountSetups[0];

        assert.equal(
            email.recipientEmail,
            state.eligibleUser.email
        );

        assert.equal(
            email.expertUsername,
            state.expertUsername
        );

        assert.equal(
            email.userId,
            state.eligibleUser.user_id
        );

        assert.match(
            email.setupToken,
            /^[A-Za-z0-9_-]{43}$/
        );

        state.setupToken =
            email.setupToken;
    }
);


// TEST 36

await t.test(
    "Password setup token stored securely as hash",
    async () => {
        const { rows } = await pool.query(
            `
                SELECT
                    challenge_id,
                    challenge_hash,
                    challenge_type,
                    consumed_at
                FROM booking_expert_auth_challenges
                WHERE expert_id = $1
                  AND challenge_type = 'password_setup'
                  AND consumed_at IS NULL
            `,
            [state.expertId]
        );

        assert.equal(rows.length, 1);

        const challenge = rows[0];

        assert.notEqual(
            challenge.challenge_hash,
            state.setupToken
        );

        assert.equal(
            challenge.challenge_hash,
            hashPasswordSetupToken(
                state.setupToken
            )
        );

        assert.equal(
            challenge.consumed_at,
            null
        );

        state.setupChallengeId =
            challenge.challenge_id;
    }
);


// TEST 37

await t.test(
    "Password setup token expires exactly in 15 minutes",
    async () => {
        const { rows } = await pool.query(
            `
                SELECT
                    created_at,
                    expires_at,
                    EXTRACT(
                        EPOCH FROM (
                            expires_at - created_at
                        )
                    ) AS duration
                FROM booking_expert_auth_challenges
                WHERE challenge_id = $1
            `,
            [state.setupChallengeId]
        );

        const challenge = rows[0];

        const duration =
            Number(challenge.duration);

        assert.equal(
            duration,
            900
        );

        console.log(
            "[SETUP TOKEN] Validity:",
            duration,
            "seconds"
        );
    }
);


// TEST 38

await t.test(
    "Verified OTP cannot be reused",
    async () => {
        const correctOtp =
            capturedEmails.invitations[2].otp;

        await assert.rejects(
            () => verifyExpertInvitation({
                invitationId: state.invitationId,
                otp: correctOtp
            }, emailDependencies),

            error => error.statusCode === 400
        );

        assert.equal(
            capturedEmails.accountSetups.length,
            1
        );

        const { rows } = await pool.query(
            `
                SELECT COUNT(*)::INTEGER AS count
                FROM booking_expert_auth_challenges
                WHERE expert_id = $1
                  AND challenge_type = 'password_setup'
                  AND consumed_at IS NULL
            `,
            [state.expertId]
        );

        assert.equal(rows[0].count, 1);
    }
);


// TEST 39

await t.test(
    "Verified expert cannot receive another OTP invitation",
    async () => {
        await assert.rejects(
            () => resendExpertInvitation({
                adminUserId: state.admin.user_id,
                expertId: state.expertId
            }, emailDependencies),

            error => error.statusCode === 409
        );

        assert.equal(
            capturedEmails.invitations.length,
            3
        );
    }
);


// TEST 40

await t.test(
    "Immediate password setup resend is blocked",
    async () => {
        await assert.rejects(
            () => resendExpertAccountSetup({
                adminUserId: state.admin.user_id,
                expertId: state.expertId
            }, emailDependencies),

            error => error.statusCode === 429
        );

        assert.equal(
            capturedEmails.accountSetups.length,
            1
        );
    }
);

// ============================================
// BATCH 3 — PASSWORD SETUP AND ACTIVATION
// ============================================

const expertPassword = "SyntheticExpert2026!";


// TEST 41

await t.test(
    "Invalid password setup token format rejected",
    async () => {
        await assert.rejects(
            () => setupExpertPassword({
                setupToken: "invalid-token",
                password: expertPassword,
                confirmPassword: expertPassword
            }),

            error => error.statusCode === 400
        );
    }
);


// TEST 42

await t.test(
    "Unknown password setup token rejected",
    async () => {
        const unknownToken =
            Buffer.from(
                randomUUID().replaceAll("-", "")
            ).toString("base64url");

        await assert.rejects(
            () => setupExpertPassword({
                setupToken: unknownToken,
                password: expertPassword,
                confirmPassword: expertPassword
            }),

            error => error.statusCode === 400
        );
    }
);


// TEST 43

await t.test(
    "Weak expert password rejected",
    async () => {
        await assert.rejects(
            () => setupExpertPassword({
                setupToken: state.setupToken,
                password: "weak",
                confirmPassword: "weak"
            }),

            error => error.statusCode === 400
        );
    }
);


// TEST 44

await t.test(
    "Mismatched password confirmation rejected",
    async () => {
        await assert.rejects(
            () => setupExpertPassword({
                setupToken: state.setupToken,
                password: expertPassword,
                confirmPassword: "DifferentPassword2026!"
            }),

            error => error.statusCode === 400
        );
    }
);


// TEST 45

await t.test(
    "Invalid password requests do not consume setup token",
    async () => {
        const { rows } = await pool.query(
            `
                SELECT consumed_at
                FROM booking_expert_auth_challenges
                WHERE challenge_id = $1
            `,
            [state.setupChallengeId]
        );

        assert.equal(
            rows[0].consumed_at,
            null
        );

        const expert = await findExpertById(
            state.expertId
        );

        assert.equal(
            expert.onboarding_status,
            "otp_verified"
        );
    }
);


// TEST 46

await t.test(
    "Expired password setup token rejected",
    async () => {
        const { rowCount } = await pool.query(
            `
                WITH test_clock AS MATERIALIZED (
                    SELECT clock_timestamp() AS issued_at
                )

                UPDATE booking_expert_auth_challenges
                SET
                    created_at =
                        test_clock.issued_at
                        - INTERVAL '901 seconds',

                    expires_at =
                        test_clock.issued_at
                        - INTERVAL '1 second'

                FROM test_clock

                WHERE challenge_id = $1
                  AND expert_id = $2
            `,
            [
                state.setupChallengeId,
                state.expertId
            ]
        );

        assert.equal(rowCount, 1);

        await assert.rejects(
            () => setupExpertPassword({
                setupToken: state.setupToken,
                password: expertPassword,
                confirmPassword: expertPassword
            }),

            error => error.statusCode === 400
        );
    }
);


// TEST 47

await t.test(
    "Expired setup token does not activate expert",
    async () => {
        const expert = await findExpertById(
            state.expertId
        );

        assert.equal(
            expert.onboarding_status,
            "otp_verified"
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
            rows[0].expert_password_hash,
            null
        );
    }
);


// TEST 48

await t.test(
    "Admin can resend expired password setup link",
    async () => {
        state.expiredSetupToken =
            state.setupToken;

        state.expiredSetupChallengeId =
            state.setupChallengeId;

        const result =
            await resendExpertAccountSetup({
                adminUserId: state.admin.user_id,
                expertId: state.expertId
            }, emailDependencies);

        assert.equal(
            result.emailSent,
            true
        );

        assert.equal(
            result.onboardingStatus,
            "otp_verified"
        );

        assert.equal(
            capturedEmails.accountSetups.length,
            2
        );

        const latestEmail =
            capturedEmails.accountSetups[1];

        assert.notEqual(
            latestEmail.setupToken,
            state.expiredSetupToken
        );

        assert.equal(
            latestEmail.expertUsername,
            state.expertUsername
        );

        state.setupToken =
            latestEmail.setupToken;
    }
);


// TEST 49

await t.test(
    "Previous setup challenge invalidated after resend",
    async () => {
        const { rows } = await pool.query(
            `
                SELECT consumed_at
                FROM booking_expert_auth_challenges
                WHERE challenge_id = $1
            `,
            [state.expiredSetupChallengeId]
        );

        assert.ok(
            rows[0].consumed_at
        );

        await assert.rejects(
            () => setupExpertPassword({
                setupToken: state.expiredSetupToken,
                password: expertPassword,
                confirmPassword: expertPassword
            }),

            error => error.statusCode === 400
        );
    }
);


// TEST 50

await t.test(
    "Exactly one active setup challenge exists",
    async () => {
        const { rows } = await pool.query(
            `
                SELECT
                    challenge_id,
                    challenge_hash,
                    EXTRACT(
                        EPOCH FROM (
                            expires_at - created_at
                        )
                    ) AS duration

                FROM booking_expert_auth_challenges

                WHERE expert_id = $1
                  AND challenge_type = 'password_setup'
                  AND consumed_at IS NULL
                  AND expires_at > clock_timestamp()
            `,
            [state.expertId]
        );

        assert.equal(rows.length, 1);

        const challenge = rows[0];

        assert.equal(
            challenge.challenge_hash,
            hashPasswordSetupToken(
                state.setupToken
            )
        );

        assert.equal(
            Number(challenge.duration),
            900
        );

        state.setupChallengeId =
            challenge.challenge_id;
    }
);


// TEST 51

await t.test(
    "Suspended underlying member cannot activate expert",
    async () => {
        const { rowCount } = await pool.query(
            `
                UPDATE users
                SET account_status = 'suspended'
                WHERE user_id = $1
            `,
            [state.eligibleUser.user_id]
        );

        assert.equal(rowCount, 1);

        try {
            await assert.rejects(
                () => setupExpertPassword({
                    setupToken: state.setupToken,
                    password: expertPassword,
                    confirmPassword: expertPassword
                }),

                error => error.statusCode === 403
            );

            const { rows } = await pool.query(
                `
                    SELECT consumed_at
                    FROM booking_expert_auth_challenges
                    WHERE challenge_id = $1
                `,
                [state.setupChallengeId]
            );

            assert.equal(
                rows[0].consumed_at,
                null
            );

            const expert =
                await findExpertById(
                    state.expertId
                );

            assert.equal(
                expert.onboarding_status,
                "otp_verified"
            );

        } finally {
            await pool.query(
                `
                    UPDATE users
                    SET account_status = 'active'
                    WHERE user_id = $1
                `,
                [state.eligibleUser.user_id]
            );
        }
    }
);


// TEST 52

await t.test(
    "Unverified underlying member cannot activate expert",
    async () => {
        await pool.query(
            `
                UPDATE users
                SET email_verified = false
                WHERE user_id = $1
            `,
            [state.eligibleUser.user_id]
        );

        try {
            await assert.rejects(
                () => setupExpertPassword({
                    setupToken: state.setupToken,
                    password: expertPassword,
                    confirmPassword: expertPassword
                }),

                error => error.statusCode === 403
            );

            const { rows } = await pool.query(
                `
                    SELECT consumed_at
                    FROM booking_expert_auth_challenges
                    WHERE challenge_id = $1
                `,
                [state.setupChallengeId]
            );

            assert.equal(
                rows[0].consumed_at,
                null
            );

        } finally {
            await pool.query(
                `
                    UPDATE users
                    SET email_verified = true
                    WHERE user_id = $1
                `,
                [state.eligibleUser.user_id]
            );
        }
    }
);


// TEST 53

await t.test(
    "Valid password setup activates expert account",
    async () => {
        const result =
            await setupExpertPassword({
                setupToken: state.setupToken,
                password: expertPassword,
                confirmPassword: expertPassword
            });

        assert.equal(
            result.success,
            true
        );

        assert.equal(
            result.expertId,
            state.expertId
        );

        assert.equal(
            result.expertUsername,
            state.expertUsername
        );

        assert.equal(
            result.onboardingStatus,
            "active"
        );

        assert.equal(
            result.isListed,
            false
        );

        assert.equal(
            Object.hasOwn(result, "password"),
            false
        );

        assert.equal(
            Object.hasOwn(result, "passwordHash"),
            false
        );

        assert.equal(
            Object.hasOwn(result, "setupToken"),
            false
        );

        console.log(
            "[EXPERT] Synthetic account activated"
        );
    }
);


// TEST 54

await t.test(
    "Expert activation persisted in database",
    async () => {
        const expert =
            await findExpertById(
                state.expertId
            );

        assert.equal(
            expert.onboarding_status,
            "active"
        );

        assert.equal(
            expert.expert_username,
            state.expertUsername
        );

        assert.equal(
            expert.is_listed,
            false
        );

        assert.equal(
            expert.user_id,
            state.eligibleUser.user_id
        );
    }
);


// TEST 55

await t.test(
    "Expert password securely hashed using bcrypt",
    async () => {
        const { rows } = await pool.query(
            `
                SELECT expert_password_hash
                FROM booking_experts
                WHERE expert_id = $1
            `,
            [state.expertId]
        );

        const passwordHash =
            rows[0].expert_password_hash;

        assert.ok(passwordHash);

        assert.notEqual(
            passwordHash,
            expertPassword
        );

        assert.match(
            passwordHash,
            /^\$2[aby]\$\d{2}\$/
        );

        assert.equal(
            await verifyPassword(
                expertPassword,
                passwordHash
            ),
            true
        );

        assert.equal(
            await verifyPassword(
                "IncorrectPassword2026!",
                passwordHash
            ),
            false
        );

        state.expertPasswordHash =
            passwordHash;
    }
);


// TEST 56

await t.test(
    "Original Unwind account password remains unchanged",
    async () => {
        const { rows } = await pool.query(
            `
                SELECT
                    password_hash,
                    role,
                    account_status,
                    email_verified
                FROM users
                WHERE user_id = $1
            `,
            [state.eligibleUser.user_id]
        );

        const user = rows[0];

        assert.equal(
            user.password_hash,
            state.originalPasswordHash
        );

        assert.notEqual(
            user.password_hash,
            state.expertPasswordHash
        );

        assert.equal(
            user.role,
            "user"
        );

        assert.equal(
            user.account_status,
            "active"
        );

        assert.equal(
            user.email_verified,
            true
        );
    }
);


// TEST 57

await t.test(
    "Password setup token consumed after activation",
    async () => {
        const { rows } = await pool.query(
            `
                SELECT
                    consumed_at,
                    created_at,
                    expires_at
                FROM booking_expert_auth_challenges
                WHERE challenge_id = $1
            `,
            [state.setupChallengeId]
        );

        const challenge = rows[0];

        assert.ok(
            challenge.consumed_at
        );

        assert.ok(
            new Date(challenge.consumed_at).getTime()
            >=
            new Date(challenge.created_at).getTime()
        );

        assert.ok(
            new Date(challenge.consumed_at).getTime()
            <
            new Date(challenge.expires_at).getTime()
        );
    }
);


// TEST 58

await t.test(
    "Consumed password setup token cannot be reused",
    async () => {
        const replacementPassword =
            "UnauthorizedReplacement2026!";

        await assert.rejects(
            () => setupExpertPassword({
                setupToken: state.setupToken,
                password: replacementPassword,
                confirmPassword: replacementPassword
            }),

            error => error.statusCode === 400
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
            rows[0].expert_password_hash,
            state.expertPasswordHash
        );
    }
);


// TEST 59

await t.test(
    "No unused password setup challenges remain",
    async () => {
        const { rows } = await pool.query(
            `
                SELECT COUNT(*)::INTEGER AS count
                FROM booking_expert_auth_challenges
                WHERE expert_id = $1
                  AND challenge_type = 'password_setup'
                  AND consumed_at IS NULL
            `,
            [state.expertId]
        );

        assert.equal(
            rows[0].count,
            0
        );
    }
);


// TEST 60

await t.test(
    "Active expert cannot receive another onboarding setup link",
    async () => {
        await assert.rejects(
            () => resendExpertAccountSetup({
                adminUserId: state.admin.user_id,
                expertId: state.expertId
            }, emailDependencies),

            error => error.statusCode === 409
        );

        assert.equal(
            capturedEmails.accountSetups.length,
            2
        );
    }
);


// TEST 61

await t.test(
    "Active expert cannot receive another onboarding invitation",
    async () => {
        await assert.rejects(
            () => resendExpertInvitation({
                adminUserId: state.admin.user_id,
                expertId: state.expertId
            }, emailDependencies),

            error => error.statusCode === 409
        );

        assert.equal(
            capturedEmails.invitations.length,
            3
        );
    }
);


// TEST 62

await t.test(
    "Account activation does not automatically create login sessions",
    async () => {
        const { rows } = await pool.query(
            `
                SELECT COUNT(*)::INTEGER AS count
                FROM booking_expert_auth_sessions
                WHERE expert_id = $1
            `,
            [state.expertId]
        );

        assert.equal(
            rows[0].count,
            0
        );
    }
);


// TEST 63

await t.test(
    "Account activation does not automatically register passkeys",
    async () => {
        const { rows } = await pool.query(
            `
                SELECT COUNT(*)::INTEGER AS count
                FROM booking_expert_passkeys
                WHERE expert_id = $1
            `,
            [state.expertId]
        );

        assert.equal(
            rows[0].count,
            0
        );
    }
);

// ============================================
// BATCH 4 — CONCURRENCY AND TRANSACTION SAFETY
// ============================================

const concurrencyState = {
    user: null,
    expertId: null,
    invitationId: null,
    otp: null,
    setupToken: null,
    setupChallengeId: null,
    expertUsername: null
};

const racePasswordA = "ConcurrentExpert2026A!";
const racePasswordB = "ConcurrentExpert2026B!";


// TEST 64

await t.test(
    "Create isolated concurrency test member",
    async () => {
        concurrencyState.user =
            await createTestUser({
                label: "race"
            });

        assert.ok(
            concurrencyState.user.user_id
        );

        assert.equal(
            concurrencyState.user.account_status,
            "active"
        );

        assert.equal(
            concurrencyState.user.email_verified,
            true
        );
    }
);


// TEST 65

await t.test(
    "Concurrent expert invitations allow only one successful request",
    async () => {
        const request = {
            adminUserId: state.admin.user_id,
            email: concurrencyState.user.email,
            displayName: "Concurrency Expert",
            specialization: "Wellness Education"
        };

        const results = await Promise.allSettled(
            Array.from(
                { length: 3 },
                () => inviteExpert(
                    request,
                    emailDependencies
                )
            )
        );

        const successful = results.filter(
            result => result.status === "fulfilled"
        );

        const rejected = results.filter(
            result => result.status === "rejected"
        );

        assert.equal(successful.length, 1);
        assert.equal(rejected.length, 2);

        for (const result of rejected) {
            assert.equal(
                result.reason.statusCode,
                409
            );
        }

        const winner = successful[0].value;

        concurrencyState.expertId =
            winner.expertId;

        concurrencyState.invitationId =
            winner.invitationId;

        assert.equal(winner.emailSent, true);
    }
);


// TEST 66

await t.test(
    "Concurrent invitations create exactly one expert account",
    async () => {
        const { rows } = await pool.query(
            `
                SELECT COUNT(*)::integer AS count
                FROM booking_experts
                WHERE user_id = $1
            `,
            [concurrencyState.user.user_id]
        );

        assert.equal(rows[0].count, 1);
    }
);


// TEST 67

await t.test(
    "Concurrent invitations create exactly one pending OTP",
    async () => {
        const { rows } = await pool.query(
            `
                SELECT COUNT(*)::integer AS count
                FROM booking_expert_invitations
                WHERE expert_id = $1
                  AND status = 'pending'
            `,
            [concurrencyState.expertId]
        );

        assert.equal(rows[0].count, 1);

        const emails =
            capturedEmails.invitations.filter(
                email =>
                    email.recipientEmail ===
                    concurrencyState.user.email
            );

        assert.equal(emails.length, 1);

        concurrencyState.otp = emails[0].otp;
    }
);


// TEST 68

await t.test(
    "Concurrent incorrect OTP requests preserve attempt limits",
    async () => {
        const incorrectOtp =
            concurrencyState.otp === "000000"
                ? "111111"
                : "000000";

        const results = await Promise.allSettled(
            Array.from(
                { length: 8 },
                () => verifyExpertInvitation({
                    invitationId:
                        concurrencyState.invitationId,

                    otp: incorrectOtp

                }, emailDependencies)
            )
        );

        assert.equal(
            results.filter(
                result =>
                    result.status === "fulfilled"
            ).length,
            0
        );

        for (const result of results) {
            assert.ok(
                [400, 429].includes(
                    result.reason.statusCode
                )
            );
        }

        const invitation =
            await findInvitationById(
                concurrencyState.invitationId
            );

        assert.equal(
            invitation.attempt_count,
            5
        );

        assert.equal(
            invitation.status,
            "revoked"
        );
    }
);


// TEST 69

await t.test(
    "Concurrent failed OTP requests cannot assign a username",
    async () => {
        const expert = await findExpertById(
            concurrencyState.expertId
        );

        assert.equal(
            expert.onboarding_status,
            "invited"
        );

        assert.equal(
            expert.expert_username,
            null
        );

        const { rows } = await pool.query(
            `
                SELECT COUNT(*)::integer AS count
                FROM booking_expert_auth_challenges
                WHERE expert_id = $1
            `,
            [concurrencyState.expertId]
        );

        assert.equal(rows[0].count, 0);
    }
);


// TEST 70

await t.test(
    "Concurrent resend requests allow exactly one new invitation",
    async () => {
        const { rowCount } = await pool.query(
            `
                WITH test_clock AS MATERIALIZED (
                    SELECT clock_timestamp() AS issued_at
                )
                UPDATE booking_expert_invitations
                SET
                    created_at =
                        test_clock.issued_at
                        - INTERVAL '61 seconds',

                    expires_at =
                        test_clock.issued_at
                        + INTERVAL '539 seconds'

                FROM test_clock

                WHERE invitation_id = $1
                  AND expert_id = $2
            `,
            [
                concurrencyState.invitationId,
                concurrencyState.expertId
            ]
        );

        assert.equal(rowCount, 1);

        const results = await Promise.allSettled(
            Array.from(
                { length: 3 },
                () => resendExpertInvitation({
                    adminUserId: state.admin.user_id,
                    expertId:
                        concurrencyState.expertId

                }, emailDependencies)
            )
        );

        const successful = results.filter(
            result => result.status === "fulfilled"
        );

        const rejected = results.filter(
            result => result.status === "rejected"
        );

        assert.equal(successful.length, 1);
        assert.equal(rejected.length, 2);

        for (const result of rejected) {
            assert.equal(
                result.reason.statusCode,
                429
            );
        }

        concurrencyState.previousInvitationId =
            concurrencyState.invitationId;

        concurrencyState.invitationId =
            successful[0].value.invitationId;

        const emails =
            capturedEmails.invitations.filter(
                email =>
                    email.recipientEmail ===
                    concurrencyState.user.email
            );

        assert.equal(emails.length, 2);

        concurrencyState.otp =
            emails[1].otp;
    }
);


// TEST 71

await t.test(
    "Concurrent resend leaves exactly one pending invitation",
    async () => {
        const { rows } = await pool.query(
            `
                SELECT COUNT(*)::integer AS count
                FROM booking_expert_invitations
                WHERE expert_id = $1
                  AND status = 'pending'
            `,
            [concurrencyState.expertId]
        );

        assert.equal(rows[0].count, 1);

        const previous =
            await findInvitationById(
                concurrencyState.previousInvitationId
            );

        assert.equal(
            previous.status,
            "revoked"
        );
    }
);


// TEST 72

await t.test(
    "Concurrent valid OTP requests allow only one verification",
    async () => {
        const results = await Promise.allSettled(
            Array.from(
                { length: 3 },
                () => verifyExpertInvitation({
                    invitationId:
                        concurrencyState.invitationId,

                    otp: concurrencyState.otp

                }, emailDependencies)
            )
        );

        const successful = results.filter(
            result => result.status === "fulfilled"
        );

        const rejected = results.filter(
            result => result.status === "rejected"
        );

        assert.equal(successful.length, 1);
        assert.equal(rejected.length, 2);

        assert.equal(
            successful[0].value.verified,
            true
        );

        for (const result of rejected) {
            assert.equal(
                result.reason.statusCode,
                400
            );
        }
    }
);


// TEST 73

await t.test(
    "Concurrent verification assigns one expert username",
    async () => {
        const expert = await findExpertById(
            concurrencyState.expertId
        );

        assert.equal(
            expert.onboarding_status,
            "otp_verified"
        );

        assert.match(
            expert.expert_username,
            /^concurrency_[A-Z]{3}$/
        );

        concurrencyState.expertUsername =
            expert.expert_username;

        const { rows } = await pool.query(
            `
                SELECT COUNT(*)::integer AS count
                FROM booking_experts
                WHERE LOWER(expert_username)
                    = LOWER($1)
            `,
            [concurrencyState.expertUsername]
        );

        assert.equal(rows[0].count, 1);
    }
);


// TEST 74

await t.test(
    "Concurrent verification creates exactly one setup challenge",
    async () => {
        const { rows } = await pool.query(
            `
                SELECT
                    challenge_id,
                    challenge_hash
                FROM booking_expert_auth_challenges
                WHERE expert_id = $1
                  AND challenge_type = 'password_setup'
                  AND consumed_at IS NULL
            `,
            [concurrencyState.expertId]
        );

        assert.equal(rows.length, 1);

        const emails =
            capturedEmails.accountSetups.filter(
                email =>
                    email.recipientEmail ===
                    concurrencyState.user.email
            );

        assert.equal(emails.length, 1);

        concurrencyState.setupToken =
            emails[0].setupToken;

        concurrencyState.setupChallengeId =
            rows[0].challenge_id;

        assert.equal(
            rows[0].challenge_hash,
            hashPasswordSetupToken(
                concurrencyState.setupToken
            )
        );
    }
);


// TEST 75

await t.test(
    "Concurrent setup resend allows exactly one replacement token",
    async () => {
        const { rowCount } = await pool.query(
            `
                WITH test_clock AS MATERIALIZED (
                    SELECT clock_timestamp() AS issued_at
                )
                UPDATE booking_expert_auth_challenges
                SET
                    created_at =
                        test_clock.issued_at
                        - INTERVAL '61 seconds',

                    expires_at =
                        test_clock.issued_at
                        + INTERVAL '839 seconds'

                FROM test_clock

                WHERE challenge_id = $1
                  AND expert_id = $2
            `,
            [
                concurrencyState.setupChallengeId,
                concurrencyState.expertId
            ]
        );

        assert.equal(rowCount, 1);

        concurrencyState.previousSetupToken =
            concurrencyState.setupToken;

        concurrencyState.previousSetupChallengeId =
            concurrencyState.setupChallengeId;

        const results = await Promise.allSettled(
            Array.from(
                { length: 3 },
                () => resendExpertAccountSetup({
                    adminUserId: state.admin.user_id,
                    expertId:
                        concurrencyState.expertId

                }, emailDependencies)
            )
        );

        const successful = results.filter(
            result => result.status === "fulfilled"
        );

        const rejected = results.filter(
            result => result.status === "rejected"
        );

        assert.equal(successful.length, 1);
        assert.equal(rejected.length, 2);

        for (const result of rejected) {
            assert.equal(
                result.reason.statusCode,
                429
            );
        }

        const emails =
            capturedEmails.accountSetups.filter(
                email =>
                    email.recipientEmail ===
                    concurrencyState.user.email
            );

        assert.equal(emails.length, 2);

        concurrencyState.setupToken =
            emails[1].setupToken;

        assert.notEqual(
            concurrencyState.setupToken,
            concurrencyState.previousSetupToken
        );
    }
);


// TEST 76

await t.test(
    "Replaced setup token is invalid and only one remains active",
    async () => {
        await assert.rejects(
            () => setupExpertPassword({
                setupToken:
                    concurrencyState.previousSetupToken,

                password: racePasswordA,
                confirmPassword: racePasswordA
            }),

            error => error.statusCode === 400
        );

        const { rows } = await pool.query(
            `
                SELECT
                    challenge_id,
                    challenge_hash
                FROM booking_expert_auth_challenges
                WHERE expert_id = $1
                  AND challenge_type = 'password_setup'
                  AND consumed_at IS NULL
                  AND expires_at > clock_timestamp()
            `,
            [concurrencyState.expertId]
        );

        assert.equal(rows.length, 1);

        concurrencyState.setupChallengeId =
            rows[0].challenge_id;

        assert.equal(
            rows[0].challenge_hash,
            hashPasswordSetupToken(
                concurrencyState.setupToken
            )
        );
    }
);


// TEST 77

await t.test(
    "Database rejects case-insensitive expert username collision",
    async () => {
        const db = await pool.connect();

        try {
            await db.query("BEGIN");

            await assert.rejects(
                () => db.query(
                    `
                        UPDATE booking_experts
                        SET expert_username = $1
                        WHERE expert_id = $2
                    `,
                    [
                        state.expertUsername.toUpperCase(),
                        concurrencyState.expertId
                    ]
                ),

                error => error.code === "23505"
            );

        } finally {
            try {
                await db.query("ROLLBACK");
            } finally {
                db.release();
            }
        }

        const expert = await findExpertById(
            concurrencyState.expertId
        );

        assert.equal(
            expert.expert_username,
            concurrencyState.expertUsername
        );
    }
);


// TEST 78

await t.test(
    "Database rejects multiple pending invitations for one expert",
    async () => {
        const db = await pool.connect();

        try {
            await db.query("BEGIN");

            // Retrieve the expert's current email identity version.

            const identityResult = await db.query(
                `
                    SELECT u.email_identity_version
                    FROM booking_experts e
                    JOIN users u
                        ON u.user_id = e.user_id
                    WHERE e.expert_id = $1
                `,
                [concurrencyState.expertId]
            );

            assert.equal(identityResult.rowCount, 1);

            const emailIdentityVersion =
                identityResult.rows[0].email_identity_version;

            assert.ok(emailIdentityVersion);

            // Create the first temporary pending invitation.

            await db.query(
                `
                    INSERT INTO booking_expert_invitations (
                        expert_id,
                        invited_by,
                        otp_hash,
                        email_identity_version,
                        expires_at,
                        status
                    )
                    VALUES (
                        $1,
                        $2,
                        $3,
                        $4,
                        clock_timestamp()
                            + INTERVAL '10 minutes',
                        'pending'
                    )
                `,
                [
                    concurrencyState.expertId,
                    state.admin.user_id,
                    "a".repeat(64),
                    emailIdentityVersion
                ]
            );

            // A second pending invitation must violate
            // the unique pending invitation index.

            await assert.rejects(
                () => db.query(
                    `
                        INSERT INTO booking_expert_invitations (
                            expert_id,
                            invited_by,
                            otp_hash,
                            email_identity_version,
                            expires_at,
                            status
                        )
                        VALUES (
                            $1,
                            $2,
                            $3,
                            $4,
                            clock_timestamp()
                                + INTERVAL '10 minutes',
                            'pending'
                        )
                    `,
                    [
                        concurrencyState.expertId,
                        state.admin.user_id,
                        "b".repeat(64),
                        emailIdentityVersion
                    ]
                ),

                error =>
                    error.code === "23505" &&
                    error.constraint ===
                        "idx_booking_expert_pending_invitation"
            );

        } finally {
            try {
                await db.query("ROLLBACK");
            } finally {
                db.release();
            }
        }

        const { rows } = await pool.query(
            `
                SELECT COUNT(*)::integer AS count
                FROM booking_expert_invitations
                WHERE expert_id = $1
                  AND status = 'pending'
            `,
            [concurrencyState.expertId]
        );

        assert.equal(rows[0].count, 0);
    }
);
// TEST 79

await t.test(
    "Failed activation transaction rolls back token consumption",
    async () => {
        const db = await pool.connect();

        try {
            await db.query("BEGIN");

            const consumed = await db.query(
                `
                    UPDATE booking_expert_auth_challenges
                    SET consumed_at = clock_timestamp()
                    WHERE challenge_id = $1
                      AND expert_id = $2
                      AND consumed_at IS NULL
                `,
                [
                    concurrencyState.setupChallengeId,
                    concurrencyState.expertId
                ]
            );

            assert.equal(consumed.rowCount, 1);

            // Deliberately violate the active-account
            // password requirement.

            await assert.rejects(
                () => db.query(
                    `
                        UPDATE booking_experts
                        SET
                            onboarding_status = 'active',
                            expert_password_hash = NULL
                        WHERE expert_id = $1
                    `,
                    [concurrencyState.expertId]
                ),

                error => error.code === "23514"
            );

        } finally {
            try {
                await db.query("ROLLBACK");
            } finally {
                db.release();
            }
        }

        const { rows } = await pool.query(
            `
                SELECT consumed_at
                FROM booking_expert_auth_challenges
                WHERE challenge_id = $1
            `,
            [concurrencyState.setupChallengeId]
        );

        assert.equal(
            rows[0].consumed_at,
            null
        );

        const expert = await findExpertById(
            concurrencyState.expertId
        );

        assert.equal(
            expert.onboarding_status,
            "otp_verified"
        );
    }
);


// TEST 80

await t.test(
    "Concurrent password setup requests allow exactly one activation",
    async () => {
        const passwords = [
            racePasswordA,
            racePasswordB
        ];

        const results = await Promise.allSettled(
            passwords.map(password =>
                setupExpertPassword({
                    setupToken:
                        concurrencyState.setupToken,

                    password,
                    confirmPassword: password
                })
            )
        );

        const successful = results.filter(
            result => result.status === "fulfilled"
        );

        const rejected = results.filter(
            result => result.status === "rejected"
        );

        assert.equal(successful.length, 1);
        assert.equal(rejected.length, 1);

        assert.equal(
            successful[0].value.onboardingStatus,
            "active"
        );

        assert.ok(
            [400, 409].includes(
                rejected[0].reason.statusCode
            )
        );

        const winnerIndex = results.findIndex(
            result => result.status === "fulfilled"
        );

        concurrencyState.winningPassword =
            passwords[winnerIndex];

        concurrencyState.losingPassword =
            passwords[1 - winnerIndex];

        console.log(
            "[CONCURRENCY] Exactly one activation succeeded"
        );
    }
);


// TEST 81

await t.test(
    "Concurrent activation preserves only the winning password",
    async () => {
        const { rows } = await pool.query(
            `
                SELECT
                    expert_password_hash,
                    onboarding_status
                FROM booking_experts
                WHERE expert_id = $1
            `,
            [concurrencyState.expertId]
        );

        const expert = rows[0];

        assert.equal(
            expert.onboarding_status,
            "active"
        );

        assert.equal(
            await verifyPassword(
                concurrencyState.winningPassword,
                expert.expert_password_hash
            ),
            true
        );

        assert.equal(
            await verifyPassword(
                concurrencyState.losingPassword,
                expert.expert_password_hash
            ),
            false
        );
    }
);


// TEST 82

await t.test(
    "Concurrent activation consumes all setup challenges",
    async () => {
        const { rows } = await pool.query(
            `
                SELECT COUNT(*)::integer AS count
                FROM booking_expert_auth_challenges
                WHERE expert_id = $1
                  AND challenge_type = 'password_setup'
                  AND consumed_at IS NULL
            `,
            [concurrencyState.expertId]
        );

        assert.equal(rows[0].count, 0);

        await assert.rejects(
            () => setupExpertPassword({
                setupToken:
                    concurrencyState.setupToken,

                password: racePasswordB,
                confirmPassword: racePasswordB
            }),

            error => error.statusCode === 400
        );
    }
);


// TEST 83

await t.test(
    "Final onboarding database consistency verified",
    async () => {
        const { rows } = await pool.query(
            `
                SELECT
                    e.onboarding_status,
                    e.is_listed,

                    (
                        SELECT COUNT(*)::integer
                        FROM booking_expert_invitations i
                        WHERE i.expert_id = e.expert_id
                          AND i.status = 'pending'
                    ) AS pending_invitations,

                    (
                        SELECT COUNT(*)::integer
                        FROM booking_expert_auth_challenges c
                        WHERE c.expert_id = e.expert_id
                          AND c.consumed_at IS NULL
                    ) AS unused_challenges,

                    (
                        SELECT COUNT(*)::integer
                        FROM booking_expert_auth_sessions s
                        WHERE s.expert_id = e.expert_id
                    ) AS auth_sessions

                FROM booking_experts e

                WHERE e.expert_id = ANY($1::uuid[])
            `,
            [[
                state.expertId,
                concurrencyState.expertId
            ]]
        );

        assert.equal(rows.length, 2);

        for (const expert of rows) {
            assert.equal(
                expert.onboarding_status,
                "active"
            );

            assert.equal(
                expert.is_listed,
                false
            );

            assert.equal(
                expert.pending_invitations,
                0
            );

            assert.equal(
                expert.unused_challenges,
                0
            );

            assert.equal(
                expert.auth_sessions,
                0
            );
        }

        assert.equal(
            createdUserIds.length,
            5
        );

        console.log(
            "[CONSISTENCY] Both synthetic expert accounts verified"
        );

        console.log(
            "[CONCURRENCY] Final database consistency verified"
        );
    }
);

// ============================================
// BATCH 5 — EMAIL IDENTITY SECURITY
// ============================================

await t.test(
    "Booking onboarding — Email identity security",
    async (t) => {

        const identityState = {
            user: null,
            originalEmail: null,
            expertId: null,
            invitationId: null,
            otp: null,
            originalVersion: null,
            expertUsername: null,
            oldSetupToken: null,
            newSetupToken: null
        };

        const dependencies = {
            adminUserId: state.admin.user_id
        };

        const getCurrentUser = async () => {
            const { rows } = await pool.query(
                `
                    SELECT *
                    FROM users
                    WHERE user_id = $1
                `,
                [identityState.user.user_id]
            );

            return rows[0];
        };

        const updateEmail = async (email) => {
            await pool.query(
                `
                    UPDATE users
                    SET email = $2
                    WHERE user_id = $1
                `,
                [
                    identityState.user.user_id,
                    email
                ]
            );

            return getCurrentUser();
        };

        const verifyCurrentEmail = async () => {
            await pool.query(
                `
                    UPDATE users
                    SET email_verified = TRUE
                    WHERE user_id = $1
                `,
                [identityState.user.user_id]
            );

            return getCurrentUser();
        };

        const removeCooldown = async () => {
            await pool.query(
                `
                    UPDATE booking_expert_invitations
                    SET created_at =
                        clock_timestamp()
                        - INTERVAL '2 minutes'
                    WHERE expert_id = $1
                `,
                [identityState.expertId]
            );

            await pool.query(
                `
                    UPDATE booking_expert_auth_challenges
                    SET created_at =
                        clock_timestamp()
                        - INTERVAL '2 minutes'
                    WHERE expert_id = $1
                      AND challenge_type = 'password_setup'
                `,
                [identityState.expertId]
            );
        };

        const resendInvitation = async () => {
            return resendExpertInvitation(
                {
                    ...dependencies,
                    expertId: identityState.expertId
                },
                emailDependencies
            );
        };

        const verifyInvitation = async (
            invitationId,
            otp
        ) => {
            return verifyExpertInvitation(
                {
                    invitationId,
                    otp
                },
                emailDependencies
            );
        };

        const setupPassword = async (setupToken) => {
            return setupExpertPassword({
                setupToken,
                password: "ExpertIdentity2026!",
                confirmPassword: "ExpertIdentity2026!"
            });
        };

        // ========================================
        // TEST 1 — INITIAL IDENTITY BINDING
        // ========================================

        await t.test(
            "Invitation is bound to current email identity",
            async () => {
                identityState.user =
                    await createTestUser({
                        label: "identity"
                    });

                const user = await getCurrentUser();

                identityState.originalEmail =
                    user.email;

                identityState.originalVersion =
                    user.email_identity_version;

                const result = await inviteExpert(
                    {
                        ...dependencies,
                        email: user.email,
                        displayName: "Identity Test Expert"
                    },
                    emailDependencies
                );

                identityState.expertId =
                    result.expertId;

                identityState.invitationId =
                    result.invitationId;

                identityState.otp =
                    capturedEmails.invitations.at(-1).otp;

                assert.equal(result.emailSent, true);

                const invitation =
                    await findInvitationById(
                        result.invitationId
                    );

                assert.equal(
                    invitation.email_identity_version,
                    user.email_identity_version
                );
            }
        );

        // ========================================
        // TEST 2 — EMAIL CHANGE
        // ========================================

        await t.test(
            "Email change invalidates existing identity",
            async () => {
                const user = await updateEmail(
                    `changed_${identityState.originalEmail}`
                );

                assert.equal(
                    user.email_verified,
                    false
                );

                assert.equal(
                    BigInt(user.email_identity_version),
                    BigInt(identityState.originalVersion) + 1n
                );
            }
        );

        // ========================================
        // TEST 3 — STALE INVITATION
        // ========================================

        await t.test(
            "Old invitation rejected after email change",
            async () => {
                const previousEmailCount =
                    capturedEmails.accountSetups.length;

                await assert.rejects(
                    verifyInvitation(
                        identityState.invitationId,
                        identityState.otp
                    ),
                    error => error.statusCode === 400
                );

                const invitation =
                    await findInvitationById(
                        identityState.invitationId
                    );

                assert.equal(
                    invitation.status,
                    "revoked"
                );

                assert.equal(
                    capturedEmails.accountSetups.length,
                    previousEmailCount
                );

                const expert = await findExpertById(
                    identityState.expertId
                );

                assert.equal(
                    expert.onboarding_status,
                    "invited"
                );

                assert.equal(
                    expert.expert_username,
                    null
                );
            }
        );

        // ========================================
        // TEST 4 — UNVERIFIED EMAIL
        // ========================================

        await t.test(
            "Invitation resend blocked for unverified email",
            async () => {
                await removeCooldown();

                const previousEmailCount =
                    capturedEmails.invitations.length;

                await assert.rejects(
                    resendInvitation(),
                    error => error.statusCode === 403
                );

                assert.equal(
                    capturedEmails.invitations.length,
                    previousEmailCount
                );
            }
        );

        // ========================================
        // TEST 5 — NEW VERIFIED IDENTITY
        // ========================================

        await t.test(
            "Verified new email receives fresh invitation",
            async () => {
                const user =
                    await verifyCurrentEmail();

                const result =
                    await resendInvitation();

                assert.equal(
                    result.expertId,
                    identityState.expertId
                );

                assert.equal(
                    result.onboardingRestarted,
                    false
                );

                const invitation =
                    await findInvitationById(
                        result.invitationId
                    );

                assert.equal(
                    invitation.email_identity_version,
                    user.email_identity_version
                );

                identityState.invitationId =
                    result.invitationId;

                identityState.otp =
                    capturedEmails.invitations.at(-1).otp;

                assert.equal(
                    capturedEmails.invitations.at(-1)
                        .recipientEmail,
                    user.email
                );
            }
        );

        // ========================================
        // TEST 6 — A-B-A IDENTITY CHANGE
        // ========================================

        await t.test(
            "Returning to previous email does not restore old invitation",
            async () => {
                const before = await getCurrentUser();

                await updateEmail(
                    `temporary_${identityState.originalEmail}`
                );

                await updateEmail(before.email);

                const user =
                    await verifyCurrentEmail();

                assert.equal(
                    user.email,
                    before.email
                );

                assert.equal(
                    BigInt(user.email_identity_version),
                    BigInt(before.email_identity_version) + 2n
                );

                await assert.rejects(
                    verifyInvitation(
                        identityState.invitationId,
                        identityState.otp
                    ),
                    error => error.statusCode === 400
                );

                const invitation =
                    await findInvitationById(
                        identityState.invitationId
                    );

                assert.equal(
                    invitation.status,
                    "revoked"
                );
            }
        );

        // ========================================
        // TEST 7 — PASSWORD SETUP IDENTITY
        // ========================================

        await t.test(
            "Password setup challenge is bound to verified identity",
            async () => {
                await removeCooldown();

                const result =
                    await resendInvitation();

                const otp =
                    capturedEmails.invitations.at(-1).otp;

                await verifyInvitation(
                    result.invitationId,
                    otp
                );

                const expert = await findExpertById(
                    identityState.expertId
                );

                const user = await getCurrentUser();

                identityState.expertUsername =
                    expert.expert_username;

                identityState.oldSetupToken =
                    capturedEmails.accountSetups.at(-1)
                        .setupToken;

                assert.ok(
                    identityState.expertUsername
                );

                assert.equal(
                    expert.verified_email_version,
                    user.email_identity_version
                );

                const { rows } = await pool.query(
                    `
                        SELECT email_identity_version
                        FROM booking_expert_auth_challenges
                        WHERE expert_id = $1
                          AND challenge_type = 'password_setup'
                          AND consumed_at IS NULL
                    `,
                    [identityState.expertId]
                );

                assert.equal(rows.length, 1);

                assert.equal(
                    rows[0].email_identity_version,
                    user.email_identity_version
                );
            }
        );

        // ========================================
        // TEST 8 — STALE PASSWORD SETUP
        // ========================================

        await t.test(
            "Email change blocks previous password setup token",
            async () => {
                await updateEmail(
                    `recovery_${identityState.originalEmail}`
                );

                await assert.rejects(
                    setupPassword(
                        identityState.oldSetupToken
                    ),
                    error => error.statusCode === 403
                );

                const expert = await findExpertById(
                    identityState.expertId
                );

                assert.equal(
                    expert.onboarding_status,
                    "otp_verified"
                );
            }
        );

        // ========================================
        // TEST 9 — UNVERIFIED RESTART
        // ========================================

        await t.test(
            "Onboarding restart blocked until new email is verified",
            async () => {
                await removeCooldown();

                await assert.rejects(
                    resendInvitation(),
                    error => error.statusCode === 403
                );

                const expert = await findExpertById(
                    identityState.expertId
                );

                assert.equal(
                    expert.onboarding_status,
                    "otp_verified"
                );
            }
        );

        // ========================================
        // TEST 10 — STALE VERIFIED IDENTITY
        // ========================================

        await t.test(
            "New email verification does not authorize stale setup token",
            async () => {
                await verifyCurrentEmail();

                await assert.rejects(
                    setupPassword(
                        identityState.oldSetupToken
                    ),
                    error => error.statusCode === 409
                );

                await assert.rejects(
                    resendExpertAccountSetup(
                        {
                            adminUserId: state.admin.user_id,
                            expertId: identityState.expertId
                        },
                        emailDependencies
                    ),
                    error => error.statusCode === 409
                );
            }
        );

        // ========================================
        // TEST 11 — CONCURRENT RESTART
        // ========================================

        await t.test(
            "Concurrent onboarding restarts allow exactly one success",
            async () => {
                await removeCooldown();

                const previousEmailCount =
                    capturedEmails.invitations.length;

                const results =
                    await Promise.allSettled(
                        Array.from(
                            { length: 5 },
                            () => resendInvitation()
                        )
                    );

                const successful = results.filter(
                    result =>
                        result.status === "fulfilled"
                );

                const rejected = results.filter(
                    result =>
                        result.status === "rejected"
                );

                assert.equal(successful.length, 1);
                assert.equal(rejected.length, 4);

                for (const result of rejected) {
                    assert.equal(
                        result.reason.statusCode,
                        429
                    );
                }

                const result = successful[0].value;

                assert.equal(
                    result.onboardingRestarted,
                    true
                );

                assert.equal(
                    result.expertId,
                    identityState.expertId
                );

                assert.equal(
                    capturedEmails.invitations.length,
                    previousEmailCount + 1
                );

                identityState.invitationId =
                    result.invitationId;

                identityState.otp =
                    capturedEmails.invitations.at(-1).otp;
            }
        );

        // ========================================
        // TEST 12 — RESTART CONSISTENCY
        // ========================================

        await t.test(
            "Restart preserves expert identity and invalidates old challenges",
            async () => {
                const expert = await findExpertById(
                    identityState.expertId
                );

                assert.equal(
                    expert.expert_username,
                    identityState.expertUsername
                );

                assert.equal(
                    expert.onboarding_status,
                    "invited"
                );

                assert.equal(
                    expert.verified_email_version,
                    null
                );

                assert.equal(
                    expert.is_listed,
                    false
                );

                const { rows } = await pool.query(
                    `
                        SELECT COUNT(*)::integer AS count
                        FROM booking_expert_auth_challenges
                        WHERE expert_id = $1
                          AND challenge_type = 'password_setup'
                          AND consumed_at IS NULL
                    `,
                    [identityState.expertId]
                );

                assert.equal(rows[0].count, 0);

                const pending = await pool.query(
                    `
                        SELECT COUNT(*)::integer AS count
                        FROM booking_expert_invitations
                        WHERE expert_id = $1
                          AND status = 'pending'
                    `,
                    [identityState.expertId]
                );

                assert.equal(
                    pending.rows[0].count,
                    1
                );

                await assert.rejects(
                    setupPassword(
                        identityState.oldSetupToken
                    ),
                    error => error.statusCode === 400
                );
            }
        );

        // ========================================
        // TEST 13 — FRESH OTP VERIFICATION
        // ========================================

        await t.test(
            "Fresh OTP preserves original expert username",
            async () => {
                await verifyInvitation(
                    identityState.invitationId,
                    identityState.otp
                );

                const expert = await findExpertById(
                    identityState.expertId
                );

                const user = await getCurrentUser();

                assert.equal(
                    expert.expert_username,
                    identityState.expertUsername
                );

                assert.equal(
                    expert.verified_email_version,
                    user.email_identity_version
                );

                identityState.newSetupToken =
                    capturedEmails.accountSetups.at(-1)
                        .setupToken;

                assert.notEqual(
                    identityState.newSetupToken,
                    identityState.oldSetupToken
                );
            }
        );

        // ========================================
        // TEST 14 — SUCCESSFUL ACTIVATION
        // ========================================

        await t.test(
            "Recovered expert activates with fresh password setup token",
            async () => {
                const result = await setupPassword(
                    identityState.newSetupToken
                );

                assert.equal(result.success, true);

                assert.equal(
                    result.expertId,
                    identityState.expertId
                );

                assert.equal(
                    result.expertUsername,
                    identityState.expertUsername
                );

                assert.equal(
                    result.onboardingStatus,
                    "active"
                );

                const user = await getCurrentUser();

                const { rows } = await pool.query(
                    `
                        SELECT
                            expert_password_hash,
                            verified_email_version
                        FROM booking_experts
                        WHERE expert_id = $1
                    `,
                    [identityState.expertId]
                );

                assert.equal(
                    rows[0].verified_email_version,
                    user.email_identity_version
                );

                assert.equal(
                    await verifyPassword(
                        "ExpertIdentity2026!",
                        rows[0].expert_password_hash
                    ),
                    true
                );

                assert.equal(
                    await verifyPassword(
                        "SyntheticAccount2026!",
                        user.password_hash
                    ),
                    true
                );
            }
        );

        // ========================================
        // TEST 15 — ACTIVE EXPERT PROTECTION
        // ========================================

        await t.test(
            "Active expert cannot restart onboarding",
            async () => {
                await updateEmail(
                    `active_${identityState.originalEmail}`
                );

                await verifyCurrentEmail();
                await removeCooldown();

                await assert.rejects(
                    resendInvitation(),
                    error => error.statusCode === 409
                );

                const expert = await findExpertById(
                    identityState.expertId
                );

                assert.equal(
                    expert.onboarding_status,
                    "active"
                );

                assert.equal(
                    expert.expert_username,
                    identityState.expertUsername
                );
            }
        );

        console.log(
            "[IDENTITY] Expert identity security batch completed"
        );
    }
);
await t.test(
    "Booking audit and administrative revocation",
    async (t) => {

        const auditState = {};

        const adminUserId = state.admin.user_id;

        const getAuditLogs = async (
            action,
            targetId
        ) => {
            const { rows } = await pool.query(
                `
                    SELECT *
                    FROM admin_audit_logs
                    WHERE admin_id = $1
                      AND action = $2
                      AND target_id = $3
                    ORDER BY created_at DESC
                `,
                [adminUserId, action, targetId]
            );

            return rows;
        };

        await t.test(
            "01 - Expert invitation creates audit record",
            async () => {

                auditState.user = await createTestUser({
                    label: "audit"
                });

                const result = await inviteExpert({
                    adminUserId,
                    email: auditState.user.email,
                    displayName: "Audit Test Expert",
                    ipAddress: "127.0.0.1"
                }, emailDependencies);

                auditState.expertId = result.expertId;
                auditState.invitationId =
                    result.invitationId;

                const logs = await getAuditLogs(
                    "booking_expert_invited",
                    result.expertId
                );

                assert.equal(logs.length, 1);

                assert.equal(
                    logs[0].admin_id,
                    adminUserId
                );

                assert.equal(
                    logs[0].ip_address,
                    "127.0.0.1"
                );

                assert.equal(
                    logs[0].new_value.onboarding_status,
                    "invited"
                );

                assert.equal(
                    logs[0].metadata.invitation_id,
                    result.invitationId
                );
            }
        );

        await t.test(
            "02 - Invalid audit actor rolls back invitation",
            async () => {

                const user = await createTestUser({
                    label: "auditrollback"
                });

                const emailCount =
                    capturedEmails.invitations.length;

                await assert.rejects(
                    () => inviteExpert({
                        adminUserId,
                        email: user.email,
                        displayName: "Rollback Expert",

                        // Deliberately fail audit validation.
                        ipAddress: "x".repeat(46)

                    }, emailDependencies),

                    /Invalid booking audit IP address/
                );

                const expert =
                    await findExpertByUserId(user.user_id);

                assert.equal(expert, null);

                assert.equal(
                    capturedEmails.invitations.length,
                    emailCount
                );
            }
        );

        await t.test(
            "03 - Concurrent revocations produce one audit",
            async () => {

                const results = await Promise.allSettled(
                    Array.from(
                        { length: 5 },
                        () => revokeExpertInvitation({
                            adminUserId,
                            invitationId:
                                auditState.invitationId
                        })
                    )
                );

                const successful = results.filter(
                    result => result.status === "fulfilled"
                );

                const rejected = results.filter(
                    result => result.status === "rejected"
                );

                assert.equal(successful.length, 1);
                assert.equal(rejected.length, 4);

                for (const result of rejected) {
                    assert.equal(
                        result.reason.statusCode,
                        409
                    );
                }

                const logs = await getAuditLogs(
                    "booking_invitation_revoked",
                    auditState.invitationId
                );

                assert.equal(logs.length, 1);

                assert.equal(
                    logs[0].old_value.invitation_status,
                    "pending"
                );

                assert.equal(
                    logs[0].new_value.invitation_status,
                    "revoked"
                );
            }
        );

        await t.test(
            "04 - Revoked invitation remains revoked",
            async () => {

                const invitation =
                    await findInvitationById(
                        auditState.invitationId
                    );

                assert.equal(
                    invitation.status,
                    "revoked"
                );

                const expert = await findExpertById(
                    auditState.expertId
                );

                assert.equal(
                    expert.onboarding_status,
                    "invited"
                );
            }
        );

        await t.test(
            "05 - Invitation resend creates audit record",
            async () => {

                await pool.query(
                    `
                        UPDATE booking_expert_invitations
                        SET created_at =
                            clock_timestamp()
                            - INTERVAL '2 minutes'
                        WHERE invitation_id = $1
                    `,
                    [auditState.invitationId]
                );

                const result =
                    await resendExpertInvitation({
                        adminUserId,
                        expertId: auditState.expertId
                    }, emailDependencies);

                auditState.invitationId =
                    result.invitationId;

                const logs = await getAuditLogs(
                    "booking_invitation_resent",
                    result.invitationId
                );

                assert.equal(logs.length, 1);
                assert.equal(result.emailSent, true);
            }
        );

        await t.test(
            "06 - Expired invitation cannot be revoked",
            async () => {

               await pool.query(
    `
        UPDATE booking_expert_invitations
        SET
            created_at =
                clock_timestamp() - INTERVAL '11 minutes',
            expires_at =
                clock_timestamp() - INTERVAL '1 minute'
        WHERE invitation_id = $1
    `,
    [auditState.invitationId]
);

                await assert.rejects(
                    () => revokeExpertInvitation({
                        adminUserId,
                        invitationId:
                            auditState.invitationId
                    }),

                    error => error.statusCode === 409
                );

                const invitation =
                    await findInvitationById(
                        auditState.invitationId
                    );

                assert.equal(
                    invitation.status,
                    "expired"
                );

                const logs = await getAuditLogs(
                    "booking_invitation_revoked",
                    auditState.invitationId
                );

                assert.equal(logs.length, 0);
            }
        );

        await t.test(
            "07 - Audit records contain no credential fields",
            async () => {

                const { rows } = await pool.query(
                    `
                        SELECT
                            old_value,
                            new_value,
                            metadata
                        FROM admin_audit_logs
                        WHERE admin_id = $1
                          AND action LIKE 'booking_%'
                    `,
                    [adminUserId]
                );

                assert.ok(rows.length > 0);

                const serialized = JSON.stringify(rows);

                assert.doesNotMatch(
                    serialized,
                    /"(otp|otp_hash|setupToken|setup_token|password|password_hash|challenge_hash|token_hash|expert_password_hash)"\s*:/i
                );
            }
        );
    }
);
    }
    
);
