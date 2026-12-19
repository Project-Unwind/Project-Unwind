import AppError from "../../utils/AppError.js";

import {
    lockExpertAuthIdentity
} from "../../models/booking/expertSession.model.js";

import {
    assertExpertProvisioningAuthorization
} from "./expertProvisioning.service.js";


export const EXPERT_MODERATION_ACTIONS = Object.freeze([
    "expert_suspension",
    "expert_ban",
    "expert_reinstatement"
]);


export const executeExpertModeration = async (
    db,
    {
        proposal,
        executionAdminId
    }
) => {

    if (
        !EXPERT_MODERATION_ACTIONS.includes(
            proposal.action_type
        )
    ) {
        throw new AppError(
            "Invalid expert moderation action",
            400
        );
    }
if (
    executionAdminId === proposal.target_user_id ||
    !Array.isArray(proposal.eligible_admin_ids) ||
    proposal.eligible_admin_ids.includes(
        proposal.target_user_id
    ) ||
    !proposal.eligible_admin_ids.includes(
        executionAdminId
    )
) {
    throw new AppError(
        "Conflict of interest or invalid voter eligibility",
        403
    );
}
    // Confirm majority approval before execution.

    const voteResult = await db.query(`
        SELECT COUNT(DISTINCT v.admin_id)::integer AS approvals

        FROM public.admin_moderation_votes v

        JOIN public.users u
            ON u.user_id = v.admin_id

        WHERE v.proposal_id = $1::uuid
          AND v.decision = 'approve'
          AND v.proposal_hash = $2
          AND v.admin_id = ANY($3::uuid[])
AND v.admin_id <> $4::uuid
          AND u.role = 'admin'
          AND u.account_status = 'active'
          AND u.email_verified = TRUE
    `, [
    proposal.proposal_id,
    proposal.proposal_hash,
    proposal.eligible_admin_ids,
    proposal.target_user_id
]);

    if (
        proposal.status !== "pending" ||
        voteResult.rows[0].approvals <
            proposal.required_approvals
    ) {
        throw new AppError(
            "Majority approval is required",
            403
        );
    }

    const expert = await lockExpertAuthIdentity(
        proposal.target_expert_id,
        db
    );

    if (
        !expert ||
        expert.user_id !== proposal.target_user_id ||
        !["user", "admin"].includes(expert.user_role) ||
        !expert.expert_username ||
        !expert.expert_password_hash ||
        !["active", "suspended"].includes(
            expert.onboarding_status
        )
    ) {
        throw new AppError(
            "Expert is not eligible for moderation",
            409
        );
    }

    const { rows } = await db.query(`
        SELECT
            restriction_type,
            restriction_expires_at,
            was_voluntarily_deactivated

        FROM public.booking_experts

        WHERE expert_id = $1::uuid
    `, [expert.expert_id]);

    const previous = rows[0];

    let nextStatus = "suspended";
    let restrictionType = null;
    let expiresAt = null;

    let wasVoluntarilyDeactivated =
        previous.was_voluntarily_deactivated ||
        previous.restriction_type === "voluntary";

    switch (proposal.action_type) {

        case "expert_suspension": {

            if (
                previous.restriction_type === "admin_ban"
            ) {
                throw new AppError(
                    "A banned expert requires reinstatement",
                    409
                );
            }

            const duration = Number(
                proposal.requested_duration_minutes
            );

            if (
                !Number.isInteger(duration) ||
                duration < 1 ||
                duration > 525600
            ) {
                throw new AppError(
                    "Invalid suspension duration",
                    400
                );
            }

            restrictionType = "admin_suspension";

            expiresAt = new Date(
                Date.now() + duration * 60 * 1000
            );

            break;
        }

        case "expert_ban":

            restrictionType = "admin_ban";

            break;


        case "expert_reinstatement":

            if (
                ![
                    "admin_suspension",
                    "admin_ban"
                ].includes(previous.restriction_type)
            ) {
                throw new AppError(
                    "No administrative restriction to remove",
                    409
                );
            }

            nextStatus = wasVoluntarilyDeactivated
                ? "suspended"
                : "active";

            restrictionType = wasVoluntarilyDeactivated
                ? "voluntary"
                : null;

            wasVoluntarilyDeactivated = false;

            break;
    }


    const result = await db.query(`
        UPDATE public.booking_experts

        SET
            onboarding_status = $2,
            restriction_type = $3,
            restriction_expires_at = $4,
            restriction_proposal_id = $5,
            was_voluntarily_deactivated = $6,
            is_listed = FALSE,
            updated_at = clock_timestamp()

        WHERE expert_id = $1::uuid

        RETURNING
            expert_id,
            user_id,
            onboarding_status,
            restriction_type,
            restriction_expires_at,
            is_listed
    `, [
        expert.expert_id,
        nextStatus,
        restrictionType,
        expiresAt,

        proposal.action_type === "expert_reinstatement"
            ? null
            : proposal.proposal_id,

        wasVoluntarilyDeactivated
    ]);

    const updated = result.rows[0];

    if (nextStatus === "active") {
        await assertExpertProvisioningAuthorization(
            expert.expert_id,
            db
        );
    }


    // Reuse existing moderation history.

    await db.query(`
        INSERT INTO public.moderation_actions (
            admin_id,
            target_user_id,
            action_type,
            target_type,
            target_id,
            reason,
            duration_minutes,
            expires_at,
            metadata
        )
        VALUES (
            $1, $2, $3, 'expert',
            $4, $5, $6, $7, $8
        )
    `, [
        executionAdminId,
        expert.user_id,
        proposal.action_type,
        expert.expert_id,
        proposal.reason,
        proposal.requested_duration_minutes,
        expiresAt,
        {
            proposalId: proposal.proposal_id,
            approvedByMajority: true,
            regularAccountPreserved: true
        }
    ]);


    // Reuse existing admin audit logs.

    await db.query(`
        INSERT INTO public.admin_audit_logs (
            admin_id,
            action,
            target_type,
            target_id,
            reason,
            old_value,
            new_value,
            metadata
        )
        VALUES (
            $1, $2, 'expert', $3,
            $4, $5, $6, $7
        )
    `, [
        executionAdminId,
        proposal.action_type,
        expert.expert_id,
        proposal.reason,
        {
            onboarding_status: expert.onboarding_status,
            restriction_type: previous.restriction_type,
            restriction_expires_at:
                previous.restriction_expires_at
        },
        updated,
        {
            proposalId: proposal.proposal_id,
            approvedByMajority: true
        }
    ]);


    return {
        expert: updated,
        expiresAt,
        regularAccountPreserved: true
    };
};