import pool from "../../config/database.js";
import AppError from "../../utils/AppError.js";
import bcrypt from "bcrypt";

import {
    expertIdentityVersionsMatch
} from "./expertAuth.service.js";
import {
    withExpertTransaction,
    lockExpertAuthIdentity,
    lockValidExpertSession
} from "../../models/booking/expertSession.model.js";

import {
    getExpertDeletionBlockers
} from "../../models/booking/expertDeletion.model.js";

import {
    assertExpertProvisioningAuthorization
} from "./expertProvisioning.service.js";


// ============================================
// GET EXPERT MEMBERSHIP STATUS
// ============================================

export const getExpertMembershipStatus = async (
    userId
) => {

    await restoreExpiredExpertSuspension(userId);

    const { rows } = await pool.query(`
        SELECT
            e.expert_id,
            e.display_name,
            e.onboarding_status,
            e.restriction_type,
e.restriction_expires_at,
e.is_listed,
            p.publication_status,
w.status AS workflow_status,
w.confirmed_at,
w.scheduled_at,
w.confirmation_email_status,
w.invitation_email_status

        FROM public.booking_experts e

        LEFT JOIN public.booking_expert_profiles p
            ON p.expert_id = e.expert_id
LEFT JOIN public.booking_expert_onboarding_workflows w
    ON w.expert_id = e.expert_id
        WHERE e.user_id = $1::uuid

        LIMIT 1
    `, [userId]);

    const expert = rows[0];

    if (!expert) {
        return {
            isExpert: false,
            showExpertDashboard: false
        };
    }

    return {
        isExpert:
            expert.onboarding_status !== "revoked",

        expertId: expert.expert_id,

        displayName: expert.display_name,

        status: expert.onboarding_status,

        restrictionType: expert.restriction_type,

restrictionExpiresAt: expert.restriction_expires_at,

isListed: expert.is_listed,

       publicationStatus: expert.publication_status,

onboardingWorkflow: expert.workflow_status
    ? {
        status: expert.workflow_status,

        confirmedAt: expert.confirmed_at,

        scheduledAt: expert.scheduled_at,

        confirmationEmailStatus:
            expert.confirmation_email_status,

        invitationEmailStatus:
            expert.invitation_email_status
    }
    : null,

showExpertDashboard:
    expert.onboarding_status !== "revoked",

        canDeactivate:
            expert.onboarding_status === "active",

        canReactivate:
            expert.onboarding_status === "suspended" &&
            expert.restriction_type === "voluntary",

        requiresOnboarding:
            ["invited", "otp_verified"].includes(
                expert.onboarding_status
            ),

        regularAccountPreserved: true
    };
};


// ============================================
// VOLUNTARY EXPERT DEACTIVATION
// ============================================

export const deactivateExpertMembership = async ({
    expertId,
    sessionId,
    confirmation
}) => {

    if (confirmation !== true) {
        throw new AppError(
            "Deactivation confirmation is required",
            400
        );
    }

    return withExpertTransaction(async db => {

        const expert = await lockExpertAuthIdentity(
            expertId,
            db
        );

        if (
            !expert ||
            expert.onboarding_status !== "active" ||
            expert.user_account_status !== "active" ||
            expert.email_verified !== true ||
            !expert.verified_email_version ||
            String(expert.verified_email_version) !==
                String(expert.email_identity_version)
        ) {
            throw new AppError(
                "Expert account is not eligible",
                403
            );
        }

        const session = await lockValidExpertSession({
            expertId,
            sessionId,
            emailIdentityVersion:
                expert.email_identity_version
        }, db);

        if (!session) {
            throw new AppError(
                "Invalid or expired expert session",
                401
            );
        }

        await assertExpertProvisioningAuthorization(
            expertId,
            db
        );

        const blockers = await getExpertDeletionBlockers(
            expertId,
            db
        );

        if (blockers.length > 0) {
            return {
                deactivated: false,
                blockers
            };
        }

        const { rows } = await db.query(`
            UPDATE public.booking_experts

            SET onboarding_status = 'suspended',
                restriction_type = 'voluntary',
                is_listed = FALSE,
                updated_at = clock_timestamp()

            WHERE expert_id = $1::uuid
              AND onboarding_status = 'active'
              AND restriction_type IS NULL

            RETURNING
                expert_id,
                onboarding_status,
                restriction_type,
                is_listed
        `, [expertId]);

        if (!rows[0]) {
            throw new AppError(
                "Expert account status has changed",
                409
            );
        }

        // Existing database triggers revoke expert
        // sessions, refresh tokens and public listing.

        return {
            deactivated: true,

            expertId: rows[0].expert_id,

            status: rows[0].onboarding_status,

            restrictionType:
                rows[0].restriction_type,

            isListed: false,

            regularAccountPreserved: true,

            message:
                "Expert membership temporarily deactivated"
        };
    });
};

// ============================================
// VOLUNTARY EXPERT REACTIVATION
// ============================================

export const reactivateExpertMembership = async ({
    userId,
    password,
    confirmation
}) => {

    if (
        confirmation !== true ||
        typeof password !== "string" ||
        password.length === 0 ||
        Buffer.byteLength(password, "utf8") > 72
    ) {
        throw new AppError(
            "Valid password and confirmation are required",
            400
        );
    }

    return withExpertTransaction(async db => {

        const { rows } = await db.query(`
            SELECT expert_id
            FROM public.booking_experts
            WHERE user_id = $1::uuid
        `, [userId]);

        if (!rows[0]) {
            throw new AppError(
                "Expert membership not found",
                404
            );
        }

        const expert = await lockExpertAuthIdentity(
            rows[0].expert_id,
            db
        );

        if (
            !expert ||
            expert.user_id !== userId ||
            !["user", "admin"].includes(expert.user_role) ||
            expert.user_account_status !== "active" ||
            expert.email_verified !== true ||
            !expert.expert_username ||
            !expert.expert_password_hash ||
            !expertIdentityVersionsMatch(
                expert.verified_email_version,
                expert.email_identity_version
            )
        ) {
            throw new AppError(
                "Expert membership is not eligible for reactivation",
                403
            );
        }

        if (
            expert.onboarding_status !== "suspended" ||
            expert.restriction_type !== "voluntary"
        ) {
            throw new AppError(
                "This expert membership cannot be voluntarily reactivated",
                409
            );
        }

        const passwordMatches = await bcrypt.compare(
            password,
            expert.expert_password_hash
        );

        if (!passwordMatches) {
            throw new AppError(
                "Invalid expert password",
                401
            );
        }

        const result = await db.query(`
            UPDATE public.booking_experts

            SET onboarding_status = 'active',
                restriction_type = NULL,
                is_listed = FALSE,
                updated_at = clock_timestamp()

            WHERE expert_id = $1::uuid
              AND onboarding_status = 'suspended'
              AND restriction_type = 'voluntary'

            RETURNING expert_id
        `, [expert.expert_id]);

        if (!result.rows[0]) {
            throw new AppError(
                "Expert membership status has changed",
                409
            );
        }

        // Revalidate original majority authorization.
        // Failure rolls back the entire reactivation.

        await assertExpertProvisioningAuthorization(
            expert.expert_id,
            db
        );

        // Restore listing only if the existing
        // published profile remains eligible.

        const listing = await db.query(`
            UPDATE public.booking_experts e

            SET is_listed = TRUE

            WHERE e.expert_id = $1::uuid

              AND EXISTS (
                  SELECT 1

                  FROM public.booking_expert_profiles p

                  WHERE p.expert_id = e.expert_id
                    AND p.publication_status = 'published'

                    AND public.booking_has_majority_profile_approval(
                        p.profile_id,
                        p.published_revision_id
                    )

                    AND NOT EXISTS (
                        SELECT 1
                        FROM public.booking_expert_credentials c
                        WHERE c.revision_id =
                            p.published_revision_id
                          AND c.expires_on < CURRENT_DATE
                    )
              )

            RETURNING is_listed
        `, [expert.expert_id]);

        return {
            reactivated: true,

            expertId: expert.expert_id,

            status: "active",

            restrictionType: null,

            isListed: listing.rows[0]?.is_listed === true,

            requiresExpertLogin: true,

            regularAccountPreserved: true,

            message:
                "Expert membership successfully reactivated"
        };
    });
};

export async function restoreExpiredExpertSuspension(userId) {
    return withExpertTransaction(async (db) => {

        const { rows } = await db.query(`
            SELECT
                expert_id,
                was_voluntarily_deactivated

            FROM public.booking_experts

            WHERE user_id = $1::uuid
              AND onboarding_status = 'suspended'
              AND restriction_type = 'admin_suspension'
              AND restriction_expires_at <= clock_timestamp()

            FOR UPDATE
        `, [userId]);

        const expert = rows[0];

        if (!expert) {
            return false;
        }

        const identity = await lockExpertAuthIdentity(
            expert.expert_id,
            db
        );

        if (
            !identity ||
            !["user", "admin"].includes(identity.user_role) ||
            identity.user_account_status !== "active" ||
            !identity.email_verified ||
            !identity.expert_username ||
            !identity.expert_password_hash ||
           !expertIdentityVersionsMatch(
    identity.verified_email_version,
    identity.email_identity_version
)
        ) {
            return false;
        }

        const voluntary =
            expert.was_voluntarily_deactivated;

        const result = await db.query(`
            UPDATE public.booking_experts

            SET
                onboarding_status = $2,
                restriction_type = $3,
                restriction_expires_at = NULL,
                restriction_proposal_id = NULL,
                was_voluntarily_deactivated = FALSE,
                is_listed = FALSE,
                updated_at = clock_timestamp()

            WHERE expert_id = $1::uuid
              AND onboarding_status = 'suspended'
              AND restriction_type = 'admin_suspension'
              AND restriction_expires_at <= clock_timestamp()

            RETURNING expert_id
        `, [
            expert.expert_id,
            voluntary ? "suspended" : "active",
            voluntary ? "voluntary" : null
        ]);

        if (!result.rows.length) {
            return false;
        }

        if (!voluntary) {
            await assertExpertProvisioningAuthorization(
                expert.expert_id,
                db
            );
        }

        await db.query(`
            INSERT INTO public.admin_audit_logs (
                action,
                target_type,
                target_id,
                reason,
                old_value,
                new_value,
                metadata
            )
            VALUES (
                'expert_suspension_expired',
                'expert',
                $1,
                'Temporary expert suspension expired',
                $2,
                $3,
                $4
            )
        `, [
            expert.expert_id,
            {
                restriction_type: "admin_suspension"
            },
            {
                onboarding_status:
                    voluntary ? "suspended" : "active",

                restriction_type:
                    voluntary ? "voluntary" : null
            },
            {
                automatic: true,
                regularAccountPreserved: true
            }
        ]);

        return true;
    });
}