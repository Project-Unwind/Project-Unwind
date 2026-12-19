import { randomUUID } from "node:crypto";
import pool from "../../src/config/database.js";
import {
    provisionApprovedExpert
} from "../../src/services/booking/expertProvisioning.service.js";
export function assertM5TestEnvironment() {
    if (
        process.env.NODE_ENV !== "test" ||
        process.env.BOOKING_INTEGRATION_TESTS !== "true"
    ) {
        throw new Error("Booking integration tests are not enabled");
    }

    const host = new URL(process.env.DATABASE_URL).hostname;

    if (host !== process.env.TEST_DATABASE_HOST) {
        throw new Error("Unsafe integration database");
    }
}

export async function createTestAdminSession(adminId, db = pool) {
    assertM5TestEnvironment();

    const tokenHash = randomUUID().replaceAll("-", "") +
        randomUUID().replaceAll("-", "");

    const { rows } = await db.query(
        `
        INSERT INTO admin_access_sessions (
            admin_id,
            session_token_hash,
            expires_at
        )
        VALUES ($1, $2, NOW() + INTERVAL '2 hours')
        RETURNING admin_access_session_id
        `,
        [adminId, tokenHash]
    );

    return rows[0].admin_access_session_id;
}

export async function createApprovedExpertGrant({
    userId,
    displayName = "Synthetic Test Expert",
    specialization = "Mental Wellness"
}) {
    assertM5TestEnvironment();

    const db = await pool.connect();

    try {
        await db.query("BEGIN");

        const { rows: users } = await db.query(
            `
            SELECT
                user_id,
                email,
                email_identity_version,
                role,
                account_status,
                email_verified
            FROM users
            WHERE user_id = $1
            FOR UPDATE
            `,
            [userId]
        );

        const user = users[0];

        if (
            !user ||
            user.role !== "user" ||
            user.account_status !== "active" ||
            !user.email_verified ||
            !user.email.endsWith("@example.invalid")
        ) {
            throw new Error("Ineligible synthetic applicant");
        }

        const { rows: admins } = await db.query(
            `
            SELECT user_id
            FROM users
            WHERE role = 'admin'
              AND account_status = 'active'
              AND email_verified = TRUE
            ORDER BY user_id
            `
        );

        if (!admins.length) {
            throw new Error("No eligible administrators");
        }

        const syntheticAdmins = await db.query(
            `
            SELECT user_id
            FROM users
            WHERE role = 'admin'
              AND account_status = 'active'
              AND email_verified = TRUE
              AND email LIKE '%@example.invalid'
            ORDER BY user_id
            `
        );

        const requiredApprovals =
            Math.floor(admins.length / 2) + 1;

        if (syntheticAdmins.rows.length < requiredApprovals) {
            throw new Error(
                "Insufficient synthetic administrators for majority"
            );
        }

        const { rows: applications } = await db.query(
            `
            INSERT INTO booking_expert_applications (
                user_id,
                status
            )
            VALUES ($1, 'draft')
            RETURNING application_id
            `,
            [userId]
        );

        const applicationId = applications[0].application_id;

        const { rows: revisions } = await db.query(
            `
            INSERT INTO booking_expert_application_revisions (
                application_id,
                revision_number,
                full_name,
                contact_email,
                professional_category,
                professional_title,
                specialization,
                email_identity_version,
                declaration_accepted,
                declaration_version,
                declaration_accepted_at
            )
            VALUES (
                $1, 1, $2, $3,
                'wellness_coach',
                'Test Wellness Coach',
                $4, $5, TRUE, '2.0', NOW()
            )
            RETURNING revision_id
            `,
            [
                applicationId,
                displayName,
                user.email,
                specialization,
                user.email_identity_version
            ]
        );

        const revisionId = revisions[0].revision_id;

        await db.query(
            `
            UPDATE booking_expert_application_revisions
            SET submitted_at = clock_timestamp()
            WHERE revision_id = $1
            `,
            [revisionId]
        );

        await db.query(
            `
            UPDATE booking_expert_applications
            SET status = 'submitted',
                submitted_at = clock_timestamp()
            WHERE application_id = $1
            `,
            [applicationId]
        );

        const revisionHash = "a".repeat(64);

        const openingAdminId =
            syntheticAdmins.rows[0].user_id;

        const { rows: rounds } = await db.query(
            `
            INSERT INTO booking_expert_application_voting_rounds (
                application_id,
                revision_id,
                round_number,
                opened_by,
                admin_count_snapshot,
                revision_hash
            )
            VALUES ($1, $2, 1, $3, $4, $5)
            RETURNING round_id
            `,
            [
                applicationId,
                revisionId,
                openingAdminId,
                admins.length,
                revisionHash
            ]
        );

        const roundId = rounds[0].round_id;

        await db.query(
            `
            INSERT INTO booking_expert_application_voters (
                round_id,
                admin_id
            )
            SELECT $1, user_id
            FROM users
            WHERE user_id = ANY($2::uuid[])
            `,
            [
                roundId,
                admins.map(admin => admin.user_id)
            ]
        );

        await db.query(
            `
            UPDATE booking_expert_applications
            SET status = 'under_review'
            WHERE application_id = $1
            `,
            [applicationId]
        );

        let finalReviewerId;

        for (const admin of syntheticAdmins.rows.slice(
            0,
            requiredApprovals
        )) {
            const sessionId = await createTestAdminSession(
                admin.user_id,
                db
            );

            await db.query(
                `
                INSERT INTO booking_expert_application_votes (
                    round_id,
                    admin_id,
                    admin_session_id,
                    revision_hash,
                    decision,
                    identity_verified,
                    qualifications_verified,
                    credentials_verified,
                    experience_verified
                )
                VALUES (
                    $1, $2, $3, $4,
                    'approve',
                    TRUE, TRUE, TRUE, FALSE
                )
                `,
                [
                    roundId,
                    admin.user_id,
                    sessionId,
                    revisionHash
                ]
            );

            finalReviewerId = admin.user_id;
        }

        const { rows: reviews } = await db.query(
            `
            INSERT INTO booking_expert_application_reviews (
                application_id,
                revision_id,
                reviewer_user_id,
                decision,
                identity_verified,
                qualifications_verified,
                credentials_verified,
                experience_verified
            )
            VALUES (
                $1, $2, $3,
                'approved',
                TRUE, TRUE, TRUE, FALSE
            )
            RETURNING review_id
            `,
            [
                applicationId,
                revisionId,
                finalReviewerId
            ]
        );

        await db.query(
            `
            UPDATE booking_expert_application_voting_rounds
            SET status = 'approved',
                final_review_id = $2,
                finalized_at = clock_timestamp()
            WHERE round_id = $1
            `,
            [roundId, reviews[0].review_id]
        );

        await db.query(
            `
            UPDATE booking_expert_applications
            SET status = 'approved',
                reviewed_at = clock_timestamp(),
                approved_at = clock_timestamp()
            WHERE application_id = $1
            `,
            [applicationId]
        );

        const { rows: grants } = await db.query(
            `
            SELECT booking_issue_expert_access_grant(
                $1, $2, 24
            ) AS grant_id
            `,
            [
                applicationId,
                "Synthetic M5 integration test"
            ]
        );

        await db.query("SET CONSTRAINTS ALL IMMEDIATE");

        await db.query("COMMIT");

        return {
            userId,
            applicationId,
            revisionId,
            roundId,
            grantId: grants[0].grant_id
        };

    } catch (error) {
        await db.query("ROLLBACK");
        throw error;

    } finally {
        db.release();
    }
}

export async function createActiveExpertFixture({
    userId,
    username,
    passwordHash,
    displayName = "Synthetic Test Expert",
    specialization = "Mental Wellness"
}) {
    assertM5TestEnvironment();

    const grant = await createApprovedExpertGrant({
        userId,
        displayName,
        specialization
    });

    const db = await pool.connect();

    try {
        await db.query("BEGIN");

        const { rows: admins } = await db.query(`
            SELECT user_id
            FROM users
            WHERE role = 'admin'
              AND account_status = 'active'
              AND email_verified = TRUE
              AND email LIKE '%@example.invalid'
            ORDER BY user_id
            LIMIT 1
        `);

        if (!admins.length) {
            throw new Error(
                "No synthetic administrator available"
            );
        }

        const adminUserId = admins[0].user_id;

        const adminSessionId =
            await createTestAdminSession(
                adminUserId,
                db
            );

        const { expert, user, profile } =
            await provisionApprovedExpert({
                grantId: grant.grantId,
                adminUserId,
                adminSessionId
            }, db);

        if (!profile?.profileId) {
            throw new Error(
                "Expert profile initialization failed"
            );
        }

        const { rowCount: verifiedCount } =
            await db.query(`
                UPDATE booking_experts
                SET onboarding_status = 'otp_verified',
                    verified_email_version = $2
                WHERE expert_id = $1
                  AND onboarding_status = 'invited'
            `, [
                expert.expert_id,
                user.email_identity_version
            ]);

        if (verifiedCount !== 1) {
            throw new Error(
                "Synthetic OTP verification failed"
            );
        }

        const { rows } = await db.query(`
            UPDATE booking_experts
            SET onboarding_status = 'active',
                expert_username = $2,
                expert_password_hash = $3,
                is_listed = FALSE
            WHERE expert_id = $1
              AND onboarding_status = 'otp_verified'
            RETURNING expert_id, user_id, expert_username
        `, [
            expert.expert_id,
            username,
            passwordHash
        ]);

        if (rows.length !== 1) {
            throw new Error(
                "Synthetic expert activation failed"
            );
        }

        await db.query(
            "SET CONSTRAINTS ALL IMMEDIATE"
        );

        await db.query("COMMIT");

        return {
            expertId: rows[0].expert_id,
            userId: rows[0].user_id,
            username: rows[0].expert_username,
            applicationId: grant.applicationId,
            profileId: profile.profileId
        };

    } catch (error) {
        await db.query("ROLLBACK");
        throw error;

    } finally {
        db.release();
    }
}

// ============================================
// SUBMITTED APPLICATION FOR REAL VOTING TESTS
// ============================================

export async function createSubmittedApplicationFixture({
    userId,
    displayName = "Synthetic Voting Expert"
}) {
    assertM5TestEnvironment();

    const db = await pool.connect();

    try {
        await db.query("BEGIN");

        const { rows: users } = await db.query(`
            SELECT
                user_id,
                email,
                email_identity_version,
                role,
                account_status,
                email_verified
            FROM users
            WHERE user_id = $1
            FOR UPDATE
        `, [userId]);

        const user = users[0];

        if (
            !user ||
            user.role !== "user" ||
            user.account_status !== "active" ||
            !user.email_verified ||
            !user.email.endsWith("@example.invalid")
        ) {
            throw new Error("Ineligible synthetic applicant");
        }

        const { rows: applications } = await db.query(`
            INSERT INTO booking_expert_applications (
                user_id,
                status
            )
            VALUES ($1, 'draft')
            RETURNING application_id
        `, [userId]);

        const applicationId =
            applications[0].application_id;

        const { rows: revisions } = await db.query(`
            INSERT INTO booking_expert_application_revisions (
                application_id,
                revision_number,
                full_name,
                contact_email,
                contact_phone,
                professional_category,
                professional_title,
                specialization,
                years_of_experience,
                professional_summary,
                motivation,
                country,
                state,
                city,
                languages,
                email_identity_version,
                declaration_accepted,
                declaration_version,
                declaration_accepted_at
            )
            VALUES (
                $1, 1, $2, $3,
                '+919000000000',
                'wellness_coach',
                'Synthetic Wellness Coach',
                'Mental Wellness',
                5,
                'Synthetic professional summary for integration testing.',
                'Synthetic motivation for expert application testing.',
                'India',
                'Maharashtra',
                'Mumbai',
                '["English"]'::jsonb,
                $4,
                TRUE,
                '2.0',
                clock_timestamp()
            )
            RETURNING revision_id
        `, [
            applicationId,
            displayName,
            user.email,
            user.email_identity_version
        ]);

        const revisionId =
            revisions[0].revision_id;

        // Synthetic qualification.

        const { rows: qualifications } = await db.query(`
            INSERT INTO booking_expert_application_qualifications (
                revision_id,
                qualification_type,
                qualification_name,
                institution_name,
                completion_year
            )
            VALUES (
                $1,
                'certification',
                'Synthetic Wellness Certification',
                'Synthetic Test Institution',
                2020
            )
            RETURNING qualification_id
        `, [revisionId]);

        const qualificationId =
            qualifications[0].qualification_id;

        // Synthetic document metadata.
        // No external storage or real documents are used.

        const documents = [
            {
                type: "identity_proof",
                qualificationId: null
            },
            {
                type: "training_certificate",
                qualificationId
            }
        ];

        for (const document of documents) {

            const assetId = randomUUID();

            await db.query(`
                INSERT INTO booking_expert_application_documents (
                    revision_id,
                    qualification_id,
                    document_type,
                    original_filename,
                    mime_type,
                    file_size_bytes,
                    sha256_checksum,
                    storage_provider,
                    storage_asset_id,
                    storage_public_id,
                    storage_resource_type,
                    storage_delivery_type,
                    scan_status,
                    scanned_at
                )
                VALUES (
                    $1, $2, $3,
                    'synthetic-test.pdf',
                    'application/pdf',
                    1024,
                    $4,
                    'cloudinary',
                    $5,
                    $6,
                    'raw',
                    'authenticated',
                    'clean',
                    clock_timestamp()
                )
            `, [
                revisionId,
                document.qualificationId,
                document.type,
                "a".repeat(64),
                assetId,
                `synthetic-tests/${assetId}`
            ]);
        }

        // Accept declaration after all evidence has been added.

await db.query(`
    UPDATE booking_expert_application_revisions
    SET declaration_accepted = TRUE,
        declaration_version = '2.0',
        declaration_accepted_at = clock_timestamp()
    WHERE revision_id = $1
`, [revisionId]);

// Submit the completed revision.

await db.query(`
    UPDATE booking_expert_application_revisions
    SET submitted_at = clock_timestamp()
    WHERE revision_id = $1
`, [revisionId]);

        await db.query(`
            UPDATE booking_expert_applications
            SET status = 'submitted',
                submitted_at = clock_timestamp()
            WHERE application_id = $1
        `, [applicationId]);

        await db.query(
            "SET CONSTRAINTS ALL IMMEDIATE"
        );

        await db.query("COMMIT");

        return {
            userId,
            applicationId,
            revisionId,
            qualificationId
        };

    } catch (error) {
        await db.query("ROLLBACK");
        throw error;

    } finally {
        db.release();
    }
}