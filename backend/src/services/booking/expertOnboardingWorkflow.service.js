import {
    randomBytes,
    createHash
} from "node:crypto";

import pool from "../../config/database.js";
import AppError from "../../utils/AppError.js";

import {
    sendExpertConfirmationEmail
} from "./expertEmail.service.js";


const hashToken = (token) =>
    createHash("sha256")
        .update(token)
        .digest("hex");


// ============================================
// CREATE PARTICIPATION WORKFLOW
// ============================================

export const createExpertOnboardingWorkflow = async (
    {
        applicationId,
        expert,
        user,
        adminUserId
    },
    db
) => {

    const confirmationToken =
        randomBytes(32).toString("base64url");

    const { rows } = await db.query(`
        INSERT INTO public.booking_expert_onboarding_workflows (
            application_id,
            expert_id,
            user_id,
            approved_by,
            email_identity_version,
            confirmation_token_hash
        )
        VALUES ($1, $2, $3, $4, $5, $6)

        RETURNING
            workflow_id,
            status,
            confirmation_expires_at
    `, [
        applicationId,
        expert.expert_id,
        expert.user_id,
        adminUserId,
        user.email_identity_version,
        hashToken(confirmationToken)
    ]);

    return {
        workflow: rows[0],
        confirmationToken
    };
};


// ============================================
// DELIVER PARTICIPATION CONFIRMATION EMAIL
// ============================================

export const deliverExpertConfirmation = async ({
    workflow,
    confirmationToken,
    expert,
    user
}) => {

    let emailStatus = "unknown";

    try {

        const result =
            await sendExpertConfirmationEmail({
                userId: expert.user_id,
                recipientEmail: user.email,
                displayName: expert.display_name,
                confirmationToken
            });

        emailStatus = result.success
            ? "sent"
            : result.deliveryStatus === "failed"
                ? "failed"
                : "unknown";

    } catch (error) {

        emailStatus = [
            "EMAIL_PROVIDER_REJECTED",
            "EMAIL_LOG_CREATION_FAILED"
        ].includes(error?.code)
            ? "failed"
            : "unknown";
    }

    let trackingPersisted = true;

    try {

        const result = await pool.query(`
            UPDATE public.booking_expert_onboarding_workflows

            SET
                confirmation_email_status = $2,
                updated_at = clock_timestamp()

          WHERE workflow_id = $1
  AND confirmation_token_hash = $3
`, [
    workflow.workflow_id,
    emailStatus,
    hashToken(confirmationToken)
]);

        trackingPersisted =
            result.rowCount === 1;

    } catch {

        trackingPersisted = false;
    }

    return {
        workflowId: workflow.workflow_id,
        status: workflow.status,
        confirmationRequired: true,
        confirmationExpiresAt:
            workflow.confirmation_expires_at,
        emailSent: emailStatus === "sent",
        emailDeliveryStatus: emailStatus,
        emailTrackingPersisted: trackingPersisted,
        emailRecoveryRequired:
            emailStatus !== "sent" ||
            !trackingPersisted
    };
};


// ============================================
// CONFIRM EXPERT PARTICIPATION
// ============================================

export const confirmExpertParticipation = async (
    confirmationToken
) => {

    if (
        typeof confirmationToken !== "string" ||
        !/^[A-Za-z0-9_-]{43}$/.test(
            confirmationToken
        )
    ) {
        throw new AppError(
            "Invalid confirmation link",
            400
        );
    }

    const tokenHash =
        hashToken(confirmationToken);

    const db = await pool.connect();

    try {

        await db.query("BEGIN");

        const metadata = await db.query(`
            SELECT expert_id, user_id
            FROM public.booking_expert_onboarding_workflows
            WHERE confirmation_token_hash = $1
        `, [tokenHash]);

        if (!metadata.rowCount) {
            throw new AppError(
                "Invalid or expired confirmation link",
                400
            );
        }

        const {
            expert_id,
            user_id
        } = metadata.rows[0];

        const expertResult = await db.query(`
            SELECT expert_id, user_id, onboarding_status
            FROM public.booking_experts
            WHERE expert_id = $1
            FOR UPDATE
        `, [expert_id]);

        const userResult = await db.query(`
            SELECT
                user_id,
                role,
                account_status,
                email_verified,
                email_identity_version
            FROM public.users
            WHERE user_id = $1
            FOR UPDATE
        `, [user_id]);

        const workflowResult = await db.query(`
            SELECT *
            FROM public.booking_expert_onboarding_workflows
            WHERE confirmation_token_hash = $1
            FOR UPDATE
        `, [tokenHash]);

        const expert = expertResult.rows[0];
        const user = userResult.rows[0];
        const workflow = workflowResult.rows[0];

        if (
            !expert ||
            !user ||
            !workflow ||
            expert.user_id !== user.user_id ||
            expert.onboarding_status !== "invited" ||
            !["user", "admin"].includes(user.role) ||
            user.account_status !== "active" ||
            user.email_verified !== true ||
            String(user.email_identity_version) !==
                String(workflow.email_identity_version)
        ) {
            throw new AppError(
                "Expert onboarding is no longer eligible",
                409
            );
        }

        const authorization = await db.query(`
            SELECT public.booking_has_valid_expert_authorization(
                $1::uuid
            ) AS authorized
        `, [expert_id]);

        if (!authorization.rows[0]?.authorized) {
            throw new AppError(
                "Expert authorization is no longer valid",
                409
            );
        }

        const result = await db.query(`
            UPDATE public.booking_expert_onboarding_workflows

            SET
                status = 'scheduled',
                confirmed_at = statement_timestamp(),
                scheduled_at = statement_timestamp(),
next_attempt_at = statement_timestamp(),
                updated_at = clock_timestamp()

            WHERE workflow_id = $1
              AND status = 'awaiting_confirmation'
              AND confirmation_expires_at > clock_timestamp()

            RETURNING
                workflow_id,
                status,
                confirmed_at,
                scheduled_at
        `, [workflow.workflow_id]);

        if (!result.rowCount) {
            throw new AppError(
                "Confirmation link has expired or already been used",
                409
            );
        }

        await db.query("COMMIT");

    const confirmedWorkflow = result.rows[0];

return {
    confirmed: true,

    workflowId:
        confirmedWorkflow.workflow_id,

    status:
        confirmedWorkflow.status,

    confirmedAt:
        confirmedWorkflow.confirmed_at,

    scheduledAt:
        confirmedWorkflow.scheduled_at,

    message:
        "Participation confirmed. Your verification code and expert username will be sent shortly."
};

    } catch (error) {

        await db.query("ROLLBACK").catch(() => {});

        throw error;

    } finally {

        db.release();
    }
};

export async function resendExpertConfirmation(userId) {

    const db = await pool.connect();

    let delivery;

    try {

        await db.query("BEGIN");

        const expertResult = await db.query(`
            SELECT
                expert_id,
                user_id,
                display_name,
                onboarding_status
            FROM public.booking_experts
            WHERE user_id = $1
            FOR UPDATE
        `, [userId]);

        const expert = expertResult.rows[0];

        if (!expert || expert.onboarding_status !== "invited") {
            throw new AppError(
                "Expert onboarding is not eligible",
                409
            );
        }

        const userResult = await db.query(`
            SELECT
                user_id,
                email,
                role,
                account_status,
                email_verified,
                email_identity_version
            FROM public.users
            WHERE user_id = $1
            FOR UPDATE
        `, [userId]);

        const user = userResult.rows[0];

        const workflowResult = await db.query(`
            SELECT *
            FROM public.booking_expert_onboarding_workflows
            WHERE expert_id = $1
            FOR UPDATE
        `, [expert.expert_id]);

        const workflow = workflowResult.rows[0];

        if (
            !user ||
            !workflow ||
            workflow.user_id !== userId ||
            user.account_status !== "active" ||
            user.email_verified !== true ||
            !["user", "admin"].includes(user.role) ||
            String(user.email_identity_version) !==
                String(workflow.email_identity_version) ||
            workflow.confirmed_at !== null ||
            !["awaiting_confirmation", "expired"].includes(
                workflow.status
            )
        ) {
            throw new AppError(
                "Confirmation cannot be reissued",
                409
            );
        }

        const authorization = await db.query(`
            SELECT public.booking_has_valid_expert_authorization(
                $1::uuid
            ) AS authorized
        `, [expert.expert_id]);

        if (!authorization.rows[0]?.authorized) {
            throw new AppError(
                "Expert authorization is no longer valid",
                409
            );
        }

        const confirmationToken =
            randomBytes(32).toString("base64url");

        const result = await db.query(`
            UPDATE public.booking_expert_onboarding_workflows
            SET
                status = 'awaiting_confirmation',
                confirmation_token_hash = $2,
                confirmation_expires_at =
                    clock_timestamp() + INTERVAL '7 days',
                confirmation_email_status = 'pending',
                failure_code = NULL,
                updated_at = clock_timestamp()
            WHERE workflow_id = $1
              AND updated_at <=
                  clock_timestamp() - INTERVAL '2 minutes'
            RETURNING
                workflow_id,
                status,
                confirmation_expires_at
        `, [
            workflow.workflow_id,
            hashToken(confirmationToken)
        ]);

        if (!result.rowCount) {
            throw new AppError(
                "Please wait before requesting another confirmation email",
                429
            );
        }

        delivery = {
            workflow: result.rows[0],
            confirmationToken,
            expert,
            user
        };

        await db.query("COMMIT");

    } catch (error) {

        await db.query("ROLLBACK").catch(() => {});

        throw error;

    } finally {

        db.release();
    }

    return deliverExpertConfirmation(delivery);
}