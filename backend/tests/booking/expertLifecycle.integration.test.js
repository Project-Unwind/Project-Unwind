import assert from "node:assert/strict";
import test from "node:test";
import crypto from "node:crypto";
import dotenv from "dotenv";

dotenv.config({
    path: ".env.test",
    override: true
});

test("R2 Expert Lifecycle Integration", {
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
        createActiveExpertFixture,
        createTestAdminSession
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
        getExpertMembershipStatus,
        deactivateExpertMembership,
        reactivateExpertMembership,
        restoreExpiredExpertSuspension
    } = await import(
        "../../src/services/booking/expertLifecycle.service.js"
    );

    const {
        createExpertModerationProposal
    } = await import(
        "../../src/services/admin/adminModerationProposal.service.js"
    );

    const {
        approveModerationProposal,
        rejectModerationProposal
    } = await import(
        "../../src/services/admin/adminModerationVote.service.js"
    );

    const {
        findAuthenticatedExpertSession
    } = await import(
        "../../src/models/booking/expertSession.model.js"
    );

    const { default: brevoClient } = await import(
        "../../src/config/brevo.js"
    );

    // ============================================
    // EMAIL SAFETY
    // ============================================

    t.mock.method(
        brevoClient.transactionalEmails,
        "sendTransacEmail",
        async (payload) => {

            for (const recipient of payload.to) {
                assert.ok(
                    recipient.email.endsWith("@example.invalid"),
                    "Non-synthetic email blocked"
                );
            }

            return {
                messageId: `mock-${crypto.randomUUID()}`
            };
        }
    );

    // ============================================
    // FIXTURES
    // ============================================

    const runId = crypto.randomBytes(5).toString("hex");

    const password = "SyntheticExpert2026!";

    const passwordHash = await createPasswordHash(password);

    const createUser = async (label) => {

        const username = `r2_${label}_${runId}`;
        const email = `${username}@example.invalid`;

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
        `, [email, username, passwordHash]);

        return {
            userId: rows[0].user_id,
            username,
            email
        };
    };

    const createExpert = async (label) => {

        const user = await createUser(label);

        const expert = await createActiveExpertFixture({
            userId: user.userId,
            username: user.username,
            passwordHash,
            displayName: `Synthetic ${label}`
        });

        return { ...user, ...expert };
    };

    const regularUser = await createUser("regular");
    const expert = await createExpert("primary");
    const otherExpert = await createExpert("other");

    const { rows: eligibleAdmins } = await pool.query(`
        SELECT user_id, email
        FROM users
        WHERE role = 'admin'
          AND account_status = 'active'
          AND email_verified = TRUE
        ORDER BY user_id
    `);

    const majority = Math.floor(
        eligibleAdmins.length / 2
    ) + 1;

    const syntheticAdmins = eligibleAdmins.filter(
        admin => admin.email.endsWith("@example.invalid")
    );

    assert.ok(
        syntheticAdmins.length >= majority,
        "Insufficient synthetic administrators"
    );

    const admins = [];

    for (const admin of syntheticAdmins) {

        admins.push({
            adminId: admin.user_id,
            adminSessionId: await createTestAdminSession(
                admin.user_id
            )
        });
    }

    // ============================================
    // HELPERS
    // ============================================

    const login = (
        account = expert,
        suppliedPassword = password
    ) => loginExpert({
        username: account.username,
        password: suppliedPassword,
        device: {
            deviceName: "R2 Integration Device",
            browser: "Test Browser",
            operatingSystem: "Test OS",
            ipAddress: "127.0.0.1"
        }
    });

    const context = auth => ({
        expertId: auth.expert.expertId,
        sessionId: auth.sessionId
    });

    const getExpert = async (account = expert) => {

        const { rows } = await pool.query(`
            SELECT *
            FROM booking_experts
            WHERE expert_id = $1
        `, [account.expertId]);

        return rows[0];
    };

    const getProposal = async proposalId => {

        const { rows } = await pool.query(`
            SELECT *
            FROM admin_moderation_proposals
            WHERE proposal_id = $1
        `, [proposalId]);

        return rows[0];
    };

    const assertRegularAccount = async (
        account = expert
    ) => {

        const { rows } = await pool.query(`
            SELECT role, account_status, email_verified
            FROM users
            WHERE user_id = $1
        `, [account.userId]);

        assert.equal(rows[0].role, "user");
        assert.equal(rows[0].account_status, "active");
        assert.equal(rows[0].email_verified, true);
    };

    const assertRevoked = async auth => {

        const { rows: sessions } = await pool.query(`
            SELECT revoked_at
            FROM booking_expert_auth_sessions
            WHERE session_id = $1
        `, [auth.sessionId]);

        assert.equal(sessions.length, 1);
        assert.ok(sessions[0].revoked_at);

        const { rows: tokens } = await pool.query(`
            SELECT revoked_at
            FROM booking_expert_refresh_tokens
            WHERE session_id = $1
        `, [auth.sessionId]);

        assert.ok(tokens.length > 0);
        assert.ok(tokens.every(token => token.revoked_at));

        assert.equal(
            await findAuthenticatedExpertSession(
                auth.expert.expertId,
                auth.sessionId
            ),
            null
        );

        await assert.rejects(
            () => refreshExpertSession(auth.refreshToken),
            error => error.statusCode === 401
        );
    };

    const deactivate = auth =>
        deactivateExpertMembership({
            ...context(auth),
            confirmation: true
        });

    const reactivate = (
        account = expert,
        suppliedPassword = password
    ) => reactivateExpertMembership({
        userId: account.userId,
        password: suppliedPassword,
        confirmation: true
    });

    const propose = async (
        actionType,
        account = expert,
        durationMinutes = null
    ) => {

        const result = await createExpertModerationProposal({
            adminId: admins[0].adminId,
            expertId: account.expertId,
            actionType,
            reason: `Synthetic R2 test: ${actionType}`,
            durationMinutes
        });

        assert.ok(result.proposal.proposal_id);
        assert.equal(result.voting.approvals, 0);
        assert.equal(
            result.voting.requiredApprovals,
            majority
        );

        return result.proposal.proposal_id;
    };

    const approve = (proposalId, index) =>
        approveModerationProposal({
            proposalId,
            ...admins[index],
            ipAddress: "127.0.0.1",
            userAgent: "R2 Integration Test"
        });

    const approveMajority = async proposalId => {

        for (let i = 0; i < majority; i++) {
            await approve(proposalId, i);
        }

        assert.equal(
            (await getProposal(proposalId)).status,
            "executed"
        );
    };

    // ============================================
    // MEMBERSHIP
    // ============================================

    await t.test("01 - Regular user has no expert membership", async () => {

        const result = await getExpertMembershipStatus(
            regularUser.userId
        );

        assert.equal(result.isExpert, false);
        assert.equal(result.showExpertDashboard, false);
    });

    await t.test("02 - Active expert dashboard is available", async () => {

        const result = await getExpertMembershipStatus(
            expert.userId
        );

        assert.equal(result.isExpert, true);
        assert.equal(result.showExpertDashboard, true);
        assert.equal(result.status, "active");
        assert.equal(result.canDeactivate, true);
    });

    await t.test("03 - Expert retains ordinary user role", async () => {
        await assertRegularAccount();
    });

    await t.test("04 - Unpublished expert is not listed", async () => {
        assert.equal((await getExpert()).is_listed, false);
    });

    // ============================================
    // VOLUNTARY DEACTIVATION
    // ============================================

    let firstSession;
    let secondSession;

    await t.test("05 - Multiple expert sessions created", async () => {

        firstSession = await login();
        secondSession = await login();

        assert.notEqual(
            firstSession.sessionId,
            secondSession.sessionId
        );
    });

    await t.test("06 - Deactivation requires confirmation", async () => {

        await assert.rejects(
            () => deactivateExpertMembership({
                ...context(firstSession),
                confirmation: false
            })
        );

        assert.equal(
            (await getExpert()).onboarding_status,
            "active"
        );
    });

    await t.test("07 - Foreign session cannot deactivate expert", async () => {

        const foreign = await login(otherExpert);

        await assert.rejects(
            () => deactivateExpertMembership({
                expertId: expert.expertId,
                sessionId: foreign.sessionId,
                confirmation: true
            })
        );

        assert.equal(
            (await getExpert()).onboarding_status,
            "active"
        );
    });

    await t.test("08 - Voluntary deactivation succeeds", async () => {

        const result = await deactivate(firstSession);

        assert.equal(result.deactivated, true);

        const row = await getExpert();

        assert.equal(row.onboarding_status, "suspended");
        assert.equal(row.restriction_type, "voluntary");
        assert.equal(row.is_listed, false);
    });

    await t.test("09 - Deactivation revokes every session", async () => {

        await assertRevoked(firstSession);
        await assertRevoked(secondSession);
    });

    await t.test("10 - Deactivated expert cannot log in", async () => {

        await assert.rejects(
            () => login(),
            error => error.statusCode === 401
        );
    });

    await t.test("11 - Ordinary account remains active", async () => {

        await assertRegularAccount();

        const result = await getExpertMembershipStatus(
            expert.userId
        );

        assert.equal(result.canReactivate, true);
        assert.equal(result.canDeactivate, false);
    });

    // ============================================
    // VOLUNTARY REACTIVATION
    // ============================================

    await t.test("12 - Incorrect reactivation password rejected", async () => {

        await assert.rejects(
            () => reactivate(expert, "WrongPassword!")
        );

        assert.equal(
            (await getExpert()).restriction_type,
            "voluntary"
        );
    });

    await t.test("13 - Reactivation requires confirmation", async () => {

        await assert.rejects(
            () => reactivateExpertMembership({
                userId: expert.userId,
                password,
                confirmation: false
            })
        );
    });

    await t.test("14 - Correct password restores membership", async () => {

        const result = await reactivate();

        assert.equal(result.reactivated, true);

        const row = await getExpert();

        assert.equal(row.onboarding_status, "active");
        assert.equal(row.restriction_type, null);
    });

    await t.test("15 - Reactivation does not restore old sessions", async () => {

        await assertRevoked(firstSession);
        await assertRevoked(secondSession);
    });

    await t.test("16 - Reactivated expert can log in again", async () => {

        const auth = await login();

        assert.ok(auth.accessToken);
        assert.ok(auth.sessionId);
    });

    // ============================================
    // MAJORITY SUSPENSION
    // ============================================

    let suspensionProposal;
    let suspensionSession;

    await t.test("17 - Invalid suspension duration rejected", async () => {

        await assert.rejects(
            () => propose("expert_suspension", expert, 0)
        );
    });

    await t.test("18 - Non-admin cannot create proposal", async () => {

        await assert.rejects(
            () => createExpertModerationProposal({
                adminId: regularUser.userId,
                expertId: expert.expertId,
                actionType: "expert_ban",
                reason: "Synthetic unauthorized request"
            })
        );
    });

    await t.test("19 - Suspension proposal starts pending", async () => {

        suspensionSession = await login();

        suspensionProposal = await propose(
            "expert_suspension",
            expert,
            60
        );

        assert.equal(
            (await getProposal(suspensionProposal)).status,
            "pending"
        );

        assert.equal(
            (await getExpert()).onboarding_status,
            "active"
        );
    });

    await t.test("20 - Duplicate pending proposal rejected", async () => {

        await assert.rejects(
            () => propose("expert_ban")
        );
    });

    await t.test("21 - Suspension requires strict majority", async () => {

        for (let i = 0; i < majority - 1; i++) {

            await approve(suspensionProposal, i);

            assert.equal(
                (await getProposal(suspensionProposal)).status,
                "pending"
            );

            assert.equal(
                (await getExpert()).onboarding_status,
                "active"
            );
        }
    });

    await t.test("22 - Duplicate vote rejected", async () => {

        if (majority > 1) {

            await assert.rejects(
                () => approve(suspensionProposal, 0)
            );
        }
    });

    await t.test("23 - Final majority executes suspension", async () => {

        await approve(suspensionProposal, majority - 1);

        assert.equal(
            (await getProposal(suspensionProposal)).status,
            "executed"
        );

        const row = await getExpert();

        assert.equal(row.onboarding_status, "suspended");
        assert.equal(row.restriction_type, "admin_suspension");
        assert.ok(row.restriction_expires_at);
        assert.equal(row.is_listed, false);
    });

    await t.test("24 - Admin suspension revokes expert access only", async () => {

        await assertRevoked(suspensionSession);
        await assertRegularAccount();

        await assert.rejects(
            () => login(),
            error => error.statusCode === 401
        );

        await assert.rejects(() => reactivate());
    });

    // ============================================
    // AUTOMATIC EXPIRY
    // ============================================

    await t.test("25 - Unexpired suspension cannot restore", async () => {

        assert.equal(
            await restoreExpiredExpertSuspension(expert.userId),
            false
        );

        assert.equal(
            (await getExpert()).restriction_type,
            "admin_suspension"
        );
    });

    await t.test("26 - Expired suspension restores membership", async () => {

        // Simulate elapsed time in the disposable database.
        await pool.query(`
            UPDATE booking_experts
            SET restriction_expires_at =
                clock_timestamp() - INTERVAL '1 minute'
            WHERE expert_id = $1
        `, [expert.expertId]);

        const result = await getExpertMembershipStatus(
            expert.userId
        );

        assert.equal(result.status, "active");

        const row = await getExpert();

        assert.equal(row.restriction_type, null);
        assert.equal(row.restriction_expires_at, null);
        assert.equal(row.restriction_proposal_id, null);
    });

    await t.test("27 - Expiry requires a fresh expert login", async () => {

        await assertRevoked(suspensionSession);

        const auth = await login();

        assert.ok(auth.accessToken);
    });

    // ============================================
    // MAJORITY BAN
    // ============================================

    let banProposal;
    let banSession;

    await t.test("28 - Ban proposal does not immediately restrict expert", async () => {

        banSession = await login();

        banProposal = await propose("expert_ban");

        assert.equal(
            (await getExpert()).onboarding_status,
            "active"
        );
    });

    await t.test("29 - Majority executes expert ban", async () => {

        await approveMajority(banProposal);

        const row = await getExpert();

        assert.equal(row.onboarding_status, "suspended");
        assert.equal(row.restriction_type, "admin_ban");
        assert.equal(row.restriction_expires_at, null);
        assert.equal(row.is_listed, false);
    });

    await t.test("30 - Ban cannot be bypassed by self-reactivation", async () => {

        await assert.rejects(() => reactivate());

        await assert.rejects(
            () => login(),
            error => error.statusCode === 401
        );

        assert.equal(
            await restoreExpiredExpertSuspension(expert.userId),
            false
        );

        await assertRevoked(banSession);
        await assertRegularAccount();
    });

    // ============================================
    // MAJORITY REINSTATEMENT
    // ============================================

    await t.test("31 - Majority can reinstate banned expert", async () => {

        const proposalId = await propose(
            "expert_reinstatement"
        );

        await approveMajority(proposalId);

        const row = await getExpert();

        assert.equal(row.onboarding_status, "active");
        assert.equal(row.restriction_type, null);
        assert.equal(row.restriction_proposal_id, null);

        await assertRegularAccount();
        await assertRevoked(banSession);

        assert.ok((await login()).accessToken);
    });

    await t.test("32 - Reinstatement preserves prior voluntary deactivation", async () => {

        const auth = await login();

        await deactivate(auth);

        const banId = await propose("expert_ban");

        await approveMajority(banId);

        assert.equal(
            (await getExpert()).was_voluntarily_deactivated,
            true
        );

        const restoreId = await propose(
            "expert_reinstatement"
        );

        await approveMajority(restoreId);

        const row = await getExpert();

        assert.equal(row.onboarding_status, "suspended");
        assert.equal(row.restriction_type, "voluntary");
        assert.equal(row.was_voluntarily_deactivated, false);

        await reactivate();
    });

    // ============================================
    // REJECTION AND CONCURRENCY
    // ============================================

    await t.test("33 - Rejected proposal does not restrict expert", async () => {

        const proposalId = await propose("expert_ban");

        const requiredRejections =
            eligibleAdmins.length - majority + 1;

        for (let i = 0; i < requiredRejections; i++) {

            await rejectModerationProposal({
                proposalId,
                ...admins[i],
                ipAddress: "127.0.0.1",
                userAgent: "R2 Integration Test"
            });
        }

        assert.equal(
            (await getProposal(proposalId)).status,
            "rejected"
        );

        assert.equal(
            (await getExpert()).onboarding_status,
            "active"
        );
    });

    await t.test("34 - Concurrent deactivation cannot execute twice", async () => {

        const auth = await login(otherExpert);

        const results = await Promise.allSettled([
            deactivate(auth),
            deactivate(auth)
        ]);

        assert.equal(
            results.filter(result =>
                result.status === "fulfilled" &&
                result.value.deactivated === true
            ).length,
            1
        );

        await assertRevoked(auth);
        await assertRegularAccount(otherExpert);

        await reactivate(otherExpert);
    });

    await t.test("35 - Expert moderation does not affect other experts", async () => {

        assert.equal(
            (await getExpert(otherExpert)).onboarding_status,
            "active"
        );

        assert.ok((await login(otherExpert)).accessToken);

        await assertRegularAccount(otherExpert);
    });

    await t.test("36 - Expert moderation actions are audited", async () => {

        const { rows } = await pool.query(`
            SELECT action
            FROM admin_audit_logs
            WHERE target_type = 'expert'
              AND target_id = $1
        `, [expert.expertId]);

        assert.ok(rows.length >= 3);
    });

    console.log("[COMPLETE] R2 lifecycle integration finished");
    console.log("[CLEANUP] Synthetic fixtures retained in test database");
});