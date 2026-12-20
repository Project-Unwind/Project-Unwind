import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import dotenv from "dotenv";

dotenv.config({
    path: ".env.test",
    override: true
});

test(
    "M5 Automatic Majority Expert Provisioning",
    async t => {

        assert.equal(process.env.NODE_ENV, "test");
        assert.equal(
            process.env.BOOKING_INTEGRATION_TESTS,
            "true"
        );

        assert.ok(process.env.TEST_DATABASE_HOST);

        assert.equal(
            new URL(process.env.DATABASE_URL).hostname,
            process.env.TEST_DATABASE_HOST
        );

        const { default: pool } =
            await import("../../src/config/database.js");

        const {
            assertM5TestEnvironment,
            createTestAdminSession,
            createSubmittedApplicationFixture
        } = await import("../helpers/m5ExpertFixture.js");

        assertM5TestEnvironment();

        t.after(async () => {
            t.mock.restoreAll();
            await pool.end();
        });

        const { default: brevoClient } =
            await import("../../src/config/brevo.js");

        const {
            startAdminApplicationReview
        } = await import(
            "../../src/services/booking/adminExpertApplication.service.js"
        );

        const {
            submitAdminApplicationVote
        } = await import(
            "../../src/services/booking/adminExpertApplicationVote.service.js"
        );

        const {
            createPasswordHash
        } = await import(
            "../../src/services/password.service.js"
        );

        const capturedEmails = [];

        let simulateEmailFailure = false;

        // ============================================
        // MOCK EMAIL TRANSPORT
        // ============================================

        t.mock.method(
            brevoClient.transactionalEmails,
            "sendTransacEmail",
            async payload => {

                for (const recipient of payload.to) {
                    assert.ok(
                        recipient.email.endsWith(
                            "@example.invalid"
                        ),
                        "Real email delivery prohibited"
                    );
                }

                if (simulateEmailFailure) {
                    throw new Error(
                        "Synthetic provider timeout"
                    );
                }

                capturedEmails.push(payload);

                return {
                    messageId: `mock-${randomUUID()}`
                };
            }
        );

        const runId =
            randomUUID().replaceAll("-", "").slice(0, 10);

        const passwordHash =
            await createPasswordHash(
                "SyntheticAccount2026!"
            );

        // ============================================
        // CREATE SYNTHETIC USER
        // ============================================

        async function createUser(label, role = "user") {

            const username =
                `auto_${label}_${runId}`;

            const { rows } = await pool.query(`
                INSERT INTO users (
                    username,
                    email,
                    password_hash,
                    role,
                    account_status,
                    email_verified
                )
                VALUES (
                    $1, $2, $3, $4,
                    'active', TRUE
                )
                RETURNING user_id, username, email, role
            `, [
                username,
                `${username}@example.invalid`,
                passwordHash,
                role
            ]);

            return rows[0];
        }

        // ============================================
        // PREPARE STABLE ADMINISTRATOR ELECTORATE
        // ============================================

        const { rows: existingAdmins } =
            await pool.query(`
                SELECT user_id, email
                FROM users
                WHERE role = 'admin'
                  AND account_status = 'active'
                  AND email_verified = TRUE
            `);

        const realAdminCount =
            existingAdmins.filter(
                admin => !admin.email.endsWith(
                    "@example.invalid"
                )
            ).length;

        const syntheticAdminCount =
            existingAdmins.length - realAdminCount;

        const additionalAdmins = Math.max(
            0,
            realAdminCount + 2 - syntheticAdminCount
        );

        for (let i = 0; i < additionalAdmins; i++) {
            await createUser(`admin${i}`, "admin");
        }

        const { rows: admins } = await pool.query(`
            SELECT user_id
            FROM users
            WHERE role = 'admin'
              AND account_status = 'active'
              AND email_verified = TRUE
              AND email LIKE '%@example.invalid'
            ORDER BY user_id
        `);

        assert.ok(admins.length >= 2);

        const adminSessions = new Map();

        for (const admin of admins) {
            adminSessions.set(
                admin.user_id,
                await createTestAdminSession(
                    admin.user_id
                )
            );
        }

        // ============================================
        // OPEN ACTUAL VOTING ROUND
        // ============================================

        async function createVotingApplication(label) {

            const user = await createUser(label);

            const fixture =
                await createSubmittedApplicationFixture({
                    userId: user.user_id
                });

            const review =
                await startAdminApplicationReview({
                    applicationId: fixture.applicationId,
                    adminId: admins[0].user_id,
                    adminSessionId: adminSessions.get(
                        admins[0].user_id
                    )
                });

            assert.equal(
                review.application.status,
                "under_review"
            );

            assert.equal(
                review.round.status,
                "pending"
            );

            const requiredApprovals =
                Number(review.round.required_approvals);

            assert.ok(
                admins.length >= requiredApprovals,
                "Insufficient synthetic voters"
            );

            assert.ok(requiredApprovals >= 2);

            return {
                user,
                ...fixture,
                round: review.round,
                requiredApprovals
            };
        }

        // ============================================
        // CAST ACTUAL ADMINISTRATOR VOTE
        // ============================================

        async function castVote(
            context,
            adminIndex,
            decision = "approve"
        ) {

            const adminId =
                admins[adminIndex].user_id;

            return submitAdminApplicationVote({
                applicationId: context.applicationId,
                roundId: context.round.round_id,
                adminId,
                adminSessionId:
                    adminSessions.get(adminId),

                input: {
                    decision,
                    revisionHash:
                        context.round.revision_hash,

                    confirmation: true,

                    identityVerified: true,
                    qualificationsVerified: true,
                    credentialsVerified: true,
                    experienceVerified: false,

                    ...(decision !== "approve"
                        ? {
                            applicantFeedback:
                                "Synthetic rejection feedback"
                        }
                        : {})
                }
            });
        }

        // ============================================
        // DATABASE STATE HELPER
        // ============================================

        async function getProvisioningState(context) {

            const { rows } = await pool.query(`
                SELECT
                    a.status AS application_status,
                    a.provisioned_at,
                    u.role,
                    u.password_hash,
                    e.expert_id,
                    e.onboarding_status,
                    e.is_listed,
                    p.profile_id,
                    p.publication_status,
                    g.grant_id,
                    g.status AS grant_status
                FROM booking_expert_applications a
                JOIN users u
                    ON u.user_id = a.user_id
                LEFT JOIN booking_experts e
                    ON e.user_id = u.user_id
                LEFT JOIN booking_expert_profiles p
                    ON p.expert_id = e.expert_id
                LEFT JOIN booking_expert_access_grants g
                    ON g.application_id = a.application_id
                WHERE a.application_id = $1
            `, [context.applicationId]);

            assert.equal(rows.length, 1);

            return rows[0];
        }

        let approvedContext;
        let finalVote;

        // ============================================
        // 01 — BELOW MAJORITY
        // ============================================

        await t.test(
            "01 - Below majority does not provision expert",
            async () => {

                approvedContext =
                    await createVotingApplication(
                        "approved"
                    );

                for (
                    let i = 0;
                    i < approvedContext.requiredApprovals - 1;
                    i++
                ) {
                    const result =
                        await castVote(
                            approvedContext,
                            i
                        );

                    assert.equal(result.finalized, false);

                    assert.equal(
                        result.voting.outcome,
                        "pending"
                    );
                }

                const state =
                    await getProvisioningState(
                        approvedContext
                    );

                assert.equal(
                    state.application_status,
                    "under_review"
                );

                assert.equal(state.expert_id, null);
                assert.equal(state.grant_id, null);
                assert.equal(capturedEmails.length, 0);
            }
        );

        // ============================================
        // 02 — DUPLICATE VOTE
        // ============================================

        await t.test(
            "02 - Duplicate administrator vote rejected",
            async () => {

                await assert.rejects(
                    () => castVote(approvedContext, 0),
                    error => error.statusCode === 409
                );
            }
        );

        // ============================================
        // 03 — AUTOMATIC PROVISIONING
        // ============================================

        await t.test(
            "03 - Majority approval automatically provisions expert",
            async () => {

                finalVote = await castVote(
                    approvedContext,
                    approvedContext.requiredApprovals - 1
                );

                assert.equal(finalVote.finalized, true);

                assert.equal(
                    finalVote.voting.outcome,
                    "approved"
                );

                assert.equal(
                    finalVote.finalization.application.status,
                    "provisioned"
                );

                assert.ok(
                    finalVote.finalization.application
                        .provisioned_at
                );

                assert.equal(
                    finalVote.finalization.provisioning
                        .completed,
                    true
                );

                const state =
                    await getProvisioningState(
                        approvedContext
                    );

                assert.equal(
                    state.application_status,
                    "provisioned"
                );

                assert.equal(
                    state.grant_status,
                    "consumed"
                );

                assert.ok(state.expert_id);
                assert.ok(state.provisioned_at);
            }
        );

        // ============================================
        // 04 — NORMAL ACCOUNT PRESERVED
        // ============================================

        await t.test(
            "04 - Original user role and password preserved",
            async () => {

                const state =
                    await getProvisioningState(
                        approvedContext
                    );

                assert.equal(state.role, "user");

                assert.equal(
                    state.password_hash,
                    passwordHash
                );
            }
        );

        // ============================================
        // 05 — PROFILE INITIALIZATION
        // ============================================

        await t.test(
            "05 - Expert profile initialized but not published",
            async () => {

                const state =
                    await getProvisioningState(
                        approvedContext
                    );

                assert.ok(state.profile_id);

                assert.equal(
                    state.onboarding_status,
                    "invited"
                );

                assert.equal(
                    state.publication_status,
                    "unpublished"
                );

                assert.equal(state.is_listed, false);

                assert.equal(
                    finalVote.finalization.provisioning
                        .profileId,
                    state.profile_id
                );
            }
        );

        // ============================================
        // 06 — INVITATION DELIVERY
        // ============================================

     await t.test(
    "06 - Participation confirmation automatically delivered",
    async () => {
        const provisioning =
            finalVote.finalization.provisioning;

        assert.ok(provisioning.workflowId);
        assert.equal(provisioning.emailSent, true);
        assert.equal(capturedEmails.length, 1);

        assert.equal(
            capturedEmails[0].to[0].email,
            approvedContext.user.email
        );

        const { rows } = await pool.query(`
            SELECT
                workflow_id,
                status,
                invitation_id,
                confirmation_email_status
            FROM booking_expert_onboarding_workflows
            WHERE expert_id = $1
        `, [provisioning.expertId]);

        assert.equal(rows.length, 1);
        assert.equal(
            rows[0].workflow_id,
            provisioning.workflowId
        );
        assert.equal(
            rows[0].status,
            "awaiting_confirmation"
        );
        assert.equal(rows[0].invitation_id, null);
        assert.equal(
            rows[0].confirmation_email_status,
            "sent"
        );
    }
);

        // ============================================
        // 07 — NO DUPLICATE PROVISIONING
        // ============================================

        await t.test(
            "07 - Finalized application cannot provision twice",
            async () => {

                await assert.rejects(
                    () => castVote(approvedContext, 0),
                    error => error.statusCode === 409
                );

                const { rows } = await pool.query(`
                    SELECT COUNT(*)::integer AS count
                    FROM booking_experts
                    WHERE user_id = $1
                `, [approvedContext.userId]);

                assert.equal(rows[0].count, 1);
                assert.equal(capturedEmails.length, 1);
            }
        );

        // ============================================
        // 08 — MAJORITY REJECTION
        // ============================================

        await t.test(
            "08 - Majority rejection grants no expert privileges",
            async () => {
const emailCountBefore = capturedEmails.length;
                const context =
                    await createVotingApplication(
                        "rejected"
                    );

                let result;

                for (
                    let i = 0;
                    i < context.requiredApprovals;
                    i++
                ) {
                    result = await castVote(
                        context,
                        i,
                        "reject"
                    );
                }

                assert.equal(result.finalized, true);

                assert.equal(
                    result.voting.outcome,
                    "rejected"
                );

                const state =
                    await getProvisioningState(context);

                assert.equal(
                    state.application_status,
                    "rejected"
                );

                assert.equal(state.expert_id, null);
                assert.equal(state.grant_id, null);
                assert.equal(state.profile_id, null);
               assert.equal(
    capturedEmails.length,
    emailCountBefore
);
            }
        );

        // ============================================
        // 09 — EMAIL FAILURE AFTER COMMIT
        // ============================================

        await t.test(
            "09 - Email failure does not undo provisioning",
            async () => {

                const context =
                    await createVotingApplication(
                        "emailfailure"
                    );

                simulateEmailFailure = true;

                try {

                    let result;

                    for (
                        let i = 0;
                        i < context.requiredApprovals;
                        i++
                    ) {
                        result = await castVote(
                            context,
                            i
                        );
                    }

                    assert.equal(result.finalized, true);

                    const provisioning =
                        result.finalization.provisioning;

                    assert.equal(
                        provisioning.completed,
                        true
                    );

                    assert.equal(
                        provisioning.emailSent,
                        false
                    );

                    assert.equal(
                        provisioning.emailRecoveryRequired,
                        true
                    );

                    const state =
                        await getProvisioningState(context);

                    assert.equal(
                        state.application_status,
                        "provisioned"
                    );

                    assert.equal(
                        state.grant_status,
                        "consumed"
                    );

                    assert.ok(state.expert_id);
                    assert.ok(state.profile_id);

                } finally {
                    simulateEmailFailure = false;
                }
            }
        );

        console.log(
            "[COMPLETE] Automatic provisioning tests finished"
        );

        console.log(
            "[CLEANUP] Synthetic records retained in disposable database"
        );
    }
);