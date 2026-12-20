
import pool from "../../config/database.js";
import AppError from "../../utils/AppError.js";

import {
    findEligibleUserByEmail,
    findExpertByUserId,
    findExpertWithUserDetails,
    lockExpertById,
    lockUserIdentityById,
    resetExpertOnboarding
} from "../../models/booking/expert.model.js";

import {
    createExpertOnboardingWorkflow
} from "./expertOnboardingWorkflow.service.js";
import {
    activateExpertAccount
} from "../../models/booking/expert.model.js";

import {
    findActiveAuthChallenge,
    lockActiveAuthChallenge,
    consumeAuthChallenge
} from "../../models/booking/authChallenge.model.js";

import {
    hashPasswordSetupToken
} from "../../utils/booking/otp.util.js";

import {
    createPasswordHash
} from "../password.service.js";
import {
    provisionApprovedExpert,
    provisionMajorityApprovedExpert,
    mapProvisioningError,
    assertExpertProvisioningAuthorization
} from "./expertProvisioning.service.js";
import {
    setupExpertPasswordSchema
} from "../../validators/booking/onboarding.validator.js";

import {
    markExpertOtpVerified,
    reserveExpertUsername
} from "../../models/booking/expert.model.js";
import {
    BOOKING_AUDIT_ACTIONS,
    BOOKING_AUDIT_TARGETS,
    createBookingAuditLog
} from "./bookingAudit.service.js";
import {
    findInvitationById,
    lockInvitationForVerification,
    incrementInvitationAttempts,
    markInvitationVerified,
    expireInvitation,
    revokeInvitation,
    revokeActiveInvitation
} from "../../models/booking/invitation.model.js";

import {
    createAuthChallenge,
    invalidateExpertChallenges,
    findLatestExpertChallenge
} from "../../models/booking/authChallenge.model.js";

import {
    verifyBookingOtp,
    isValidOtpFormat,
    createPasswordSetupChallenge
} from "../../utils/booking/otp.util.js";

import {
    generateUniqueExpertUsername
} from "../../utils/booking/username.util.js";

import {
    sendExpertAccountSetupEmail
} from "./expertEmail.service.js";
import {
    createInvitation,
    revokePendingInvitationsByExpertId,
    getInvitationHistoryByExpertId
} from "../../models/booking/invitation.model.js";

import {
    createOtpChallenge,
    BOOKING_OTP_CONFIG
} from "../../utils/booking/otp.util.js";

import {
    sendExpertInvitationEmail
} from "./expertEmail.service.js";


// ============================================
// DATABASE TRANSACTION HELPER
// ============================================

const withTransaction = async (callback) => {
    const db = await pool.connect();

    try {
        await db.query("BEGIN");

        const result = await callback(db);

        await db.query("COMMIT");

        return result;
    } catch (error) {
        await db.query("ROLLBACK");
        throw error;
    } finally {
        db.release();
    }
};


// ============================================
// DATABASE AUTHORITATIVE CLOCK
// ============================================

const getDatabaseTime = async (db) => {
    const { rows } = await db.query(`
        SELECT clock_timestamp() AS database_now
    `);

    return new Date(
        rows[0].database_now
    ).getTime();
};


// ============================================
// DATABASE-BASED RESEND COOLDOWN
// ============================================

const getDatabaseResendCooldown = async (
    lastSentAt,
    db
) => {
    if (!lastSentAt) {
        return 0;
    }

    const { rows } = await db.query(
        `
            SELECT GREATEST(
                0,
                CEIL(
                    EXTRACT(
                        EPOCH FROM (
                            $1::timestamptz
                            + make_interval(
                                secs => $2::double precision
                            )
                            - clock_timestamp()
                        )
                    )
                )
            )::integer AS remaining_seconds
        `,
        [
            lastSentAt,
            BOOKING_OTP_CONFIG
                .RESEND_COOLDOWN_SECONDS
        ]
    );

    return rows[0].remaining_seconds;
};

// ============================================
// CHECK USER ELIGIBILITY
// ============================================

export const assertExpertEligibility = (user) => {
    if (!user) {
        throw new AppError(
            "The expert must already be an Unwind member",
            404
        );
    }

    const accountStatus =
        user.user_account_status ??
        user.account_status;

    if (accountStatus !== "active") {
        throw new AppError(
            "The Unwind account must be active",
            403
        );
    }

    if (user.email_verified !== true) {
        throw new AppError(
            "The Unwind email address must be verified",
            403
        );
    }
};

// ============================================
// COMPARE EMAIL IDENTITY VERSIONS
// ============================================

export const emailIdentityVersionsMatch = (
    issuedVersion,
    currentVersion
) => {
    if (
        typeof issuedVersion !== "string" ||
        typeof currentVersion !== "string"
    ) {
        return false;
    }

    const versionPattern = /^[1-9]\d*$/;

    if (
        !versionPattern.test(issuedVersion) ||
        !versionPattern.test(currentVersion)
    ) {
        return false;
    }

    return issuedVersion === currentVersion;
};

// ============================================
// ASSERT VERIFIED EXPERT EMAIL IDENTITY
// ============================================

export const assertVerifiedExpertIdentity = (
    expert,
    user
) => {
    assertExpertEligibility(user);

    if (
        !emailIdentityVersionsMatch(
            expert?.verified_email_version,
            user?.email_identity_version
        )
    ) {
        throw new AppError(
            "Email identity has changed. Expert OTP verification must be completed again.",
            409
        );
    }
};


// ============================================
// RESOLVE EXPERT DISPLAY NAME
// ============================================

const resolveDisplayName = (
    requestedName,
    user
) => {
    const displayName = (
        requestedName ||
        user.full_name ||
        user.username ||
        ""
    ).trim();

    if (
        displayName.length < 2 ||
        displayName.length > 100
    ) {
        throw new AppError(
            "A valid expert display name is required",
            400
        );
    }

    return displayName;
};


// ============================================
// CREATE INVITATION RECORD
// ============================================
const reserveOnboardingUsername = async (
    expert,
    db
) => {
    if (expert.expert_username) {
        return expert;
    }

    for (let attempt = 0; attempt < 5; attempt++) {

        const username =
            await generateUniqueExpertUsername(
                expert.display_name,
                db
            );

        await db.query(
            "SAVEPOINT reserve_expert_username"
        );

        try {

            const updatedExpert =
                await reserveExpertUsername(
                    expert.expert_id,
                    username,
                    db
                );

            if (!updatedExpert) {
                throw new AppError(
                    "Expert onboarding state has changed",
                    409
                );
            }

            await db.query(
                "RELEASE SAVEPOINT reserve_expert_username"
            );

            return updatedExpert;

        } catch (error) {

            await db.query(
                "ROLLBACK TO SAVEPOINT reserve_expert_username"
            );

            await db.query(
                "RELEASE SAVEPOINT reserve_expert_username"
            );

            const collision =
                error.code === "23505" &&
                [
                    "booking_experts_expert_username_key",
                    "idx_booking_expert_username_lower"
                ].includes(error.constraint);

            if (!collision) {
                throw error;
            }
        }
    }

    throw new AppError(
        "Unable to reserve expert username",
        503
    );
};
const issueInvitation = async ({
    expertId,
    adminUserId,
    emailIdentityVersion,
    db
}) => {
    const workflowResult = await db.query(`
    SELECT
        status,
        (
            confirmed_at IS NOT NULL
            AND scheduled_at <= clock_timestamp()
        ) AS eligible_for_invitation

    FROM public.booking_expert_onboarding_workflows

    WHERE expert_id = $1

    FOR UPDATE
`, [expertId]);

const workflow = workflowResult.rows[0];

if (
    workflow &&
    (
        !workflow.eligible_for_invitation ||
        ![
            "processing",
            "invitation_issued"
        ].includes(workflow.status)
    )
) {
    throw new AppError(
        "Participation confirmation and scheduled onboarding must be completed first",
        409
    );
}
    const expert = await lockExpertById(
    expertId,
    db
);

if (
    !expert ||
    expert.onboarding_status !== "invited"
) {
    throw new AppError(
        "Expert is not eligible for onboarding",
        409
    );
}

const reservedExpert =
    await reserveOnboardingUsername(
        expert,
        db
    );

const challenge =
    createOtpChallenge(expertId);

    const invitation = await createInvitation({
        expertId,
        invitedBy: adminUserId,
        otpHash: challenge.otpHash,

        emailIdentityVersion,

        expiryMinutes:
            BOOKING_OTP_CONFIG.EXPIRY_MINUTES,

        maxAttempts: challenge.maxAttempts
    }, db);

 return {
    invitation,
    otp: challenge.otp,
    expertUsername:
        reservedExpert.expert_username
};
};


// ============================================
// SEND EMAIL AFTER TRANSACTION COMMIT
// ============================================
// ============================================
// SAFE POST-COMMIT EMAIL DELIVERY
// ============================================

const deliverOnboardingEmail = async ({
    sendEmail,
    payload,
    referenceId,
    emailPurpose
}) => {

    try {

        const result = await sendEmail(payload);

        const emailSent =
            result?.success === true;

        return {
            emailSent,

            emailDeliveryStatus:
                emailSent
                    ? "sent"
                    : "unknown",

            emailTrackingPersisted:
                typeof result?.trackingPersisted === "boolean"
                    ? result.trackingPersisted
                    : null,

            emailRecoveryRequired:
                !emailSent
        };

    } catch (error) {

        const failureCode =
            error?.code;

        const deliveryStatus =
            failureCode === "EMAIL_PROVIDER_REJECTED"
                ? "failed"
                : failureCode === "EMAIL_LOG_CREATION_FAILED"
                    ? "not_sent"
                    : "unknown";

        console.error(
            "[BOOKING] Onboarding email delivery issue",
            {
                referenceId,
                emailPurpose,
                deliveryStatus
            }
        );

        return {
            emailSent: false,

            emailDeliveryStatus:
                deliveryStatus,

            emailTrackingPersisted:
                null,

            emailRecoveryRequired:
                true
        };

    }

};

export const deliverInvitation = async (
    {
        expert,
        user,
        invitation,
        otp
    },
    sendInvitation = sendExpertInvitationEmail
) => {
const currentExpert =
    await findExpertWithUserDetails(
        expert.expert_id
    );

if (
    !currentExpert ||
    !currentExpert.expert_username ||
    currentExpert.onboarding_status !== "invited" ||
    currentExpert.user_account_status !== "active" ||
    currentExpert.email_verified !== true ||
    currentExpert.email !== user.email ||
    !emailIdentityVersionsMatch(
        invitation.email_identity_version,
        currentExpert.email_identity_version
    )
) {
    throw new AppError(
        "Expert invitation is no longer eligible",
        409
    );
}
    const delivery =
        await deliverOnboardingEmail({

            sendEmail:
                sendInvitation,

            referenceId:
                invitation.invitation_id,

            emailPurpose:
                "expert_invitation",

            payload: {

                userId:
                    expert.user_id,

                recipientEmail:
                    user.email,

                displayName:
                    expert.display_name,

                expertUsername:
    currentExpert.expert_username,

                invitationId:
                    invitation.invitation_id,

                otp

            }

        });

    return {

        expertId:
            expert.expert_id,

        invitationId:
            invitation.invitation_id,

        displayName:
            expert.display_name,

        onboardingStatus:
            expert.onboarding_status,

        expiresAt:
            invitation.expires_at,

        provisioningCompleted:
            true,

        ...delivery,

        recoveryAction:
            delivery.emailRecoveryRequired
                ? "resend_invitation"
                : null,

        message:
            delivery.emailSent
                ? "Expert invitation accepted for delivery"
                : "Expert provisioning completed. Email delivery could not be confirmed."

    };

};



// ============================================
// INVITE NEW EXPERT
// ============================================


// ============================================
// INVITE DATABASE-AUTHORIZED EXPERT
// ============================================
export const prepareMajorityApprovedConfirmation = async (
    {
        applicationId,
        adminUserId,
        adminSessionId,
        ipAddress = null
    },
    db
) => {

    const {
        expert,
        user,
        profile,
        grantId
    } = await provisionMajorityApprovedExpert({
        applicationId,
        adminUserId,
        adminSessionId
    }, db);

    assertExpertEligibility(user);

    if (
        !profile?.profileId ||
        !profile?.revisionId ||
        profile.sourceApplicationId !== applicationId ||
        profile.revisionNumber !== 1 ||
        profile.publicationStatus !== "unpublished" ||
        expert.is_listed !== false
    ) {
        throw new AppError(
            "Expert profile initialization is incomplete",
            500
        );
    }

    const {
        workflow,
        confirmationToken
    } = await createExpertOnboardingWorkflow({
        applicationId,
        expert,
        user,
        adminUserId
    }, db);

    await createBookingAuditLog({
        adminId: adminUserId,

        action:
            BOOKING_AUDIT_ACTIONS.EXPERT_INVITED,

        targetType:
            BOOKING_AUDIT_TARGETS.EXPERT,

        targetId: expert.expert_id,

        reason:
            "Expert provisioned following majority approval; awaiting participation confirmation",

        oldValue: null,

        newValue: {
            onboarding_status:
                expert.onboarding_status,
            workflow_status:
                workflow.status,
            is_listed: false,
            profile_initialized: true
        },

        metadata: {
            grant_id: grantId,
            application_id: applicationId,
            expert_id: expert.expert_id,
            linked_user_id: expert.user_id,
            admin_session_id: adminSessionId,
            profile_id: profile.profileId,
            profile_revision_id: profile.revisionId,
            workflow_id: workflow.workflow_id,
            confirmation_required: true,
            profile_publication_required: true
        },

        ipAddress
    }, db);

    return {
        expert,
        user,
        profile,
        workflow,
        confirmationToken
    };
};
export const inviteExpert = async (
    {
        adminUserId,
        adminSessionId,
        grantId,
        ipAddress = null
    },
    {
        sendInvitation = sendExpertInvitationEmail
    } = {}
) => {

    let result;

    try {

        result = await withTransaction(async (db) => {

            // ========================================
            // DATABASE-AUTHORIZED EXPERT PROVISIONING
            // ========================================

         const {
    expert,
    user,
    profile
} = await provisionApprovedExpert(
    {
        grantId,
        adminUserId,
        adminSessionId
    },
    db
);

assertExpertEligibility(user);


// Ensure professional profile initialization
// completed before issuing the invitation.

if (
    !profile ||
    !profile.profileId ||
    !profile.revisionId ||
    !profile.sourceApplicationId ||
    !profile.sourceApplicationRevisionId ||
    profile.revisionNumber !== 1 ||
    profile.publicationStatus !== "unpublished" ||
    expert.is_listed !== false
) {

    throw new AppError(
        "Expert professional profile initialization is incomplete",
        500
    );

}


            // ========================================
            // CREATE INITIAL ONBOARDING INVITATION
            // ========================================

            const {
                invitation,
                otp
            } = await issueInvitation({

                expertId:
                    expert.expert_id,

                adminUserId,

                emailIdentityVersion:
                    user.email_identity_version,

                db

            });


            if (!invitation) {

                throw new AppError(
                    "Expert invitation could not be created",
                    500
                );

            }


            // ========================================
            // RECORD TRANSACTIONAL AUDIT
            // ========================================

            await createBookingAuditLog(
                {
                    adminId:
                        adminUserId,

                    action:
                        BOOKING_AUDIT_ACTIONS.EXPERT_INVITED,

                    targetType:
                        BOOKING_AUDIT_TARGETS.EXPERT,

                    targetId:
                        expert.expert_id,

                 reason:
    "Database-authorized expert onboarding and professional profile initialization completed",

oldValue:
    null,

newValue: {

    onboarding_status:
        expert.onboarding_status,

    invitation_status:
        invitation.status,

    is_listed:
        expert.is_listed,

    profile_initialized:
        true,

    profile_publication_status:
        profile.publicationStatus,

    profile_revision_number:
        profile.revisionNumber

},

metadata: {

    grant_id:
        grantId,

    expert_id:
        expert.expert_id,

    invitation_id:
        invitation.invitation_id,

    linked_user_id:
        expert.user_id,

    admin_session_id:
        adminSessionId,

    expires_at:
        invitation.expires_at,

    provisioning_source:
        "database_authorized_access_grant",

    source_application_id:
        profile.sourceApplicationId,

    source_application_revision_id:
        profile.sourceApplicationRevisionId,

    profile_id:
        profile.profileId,

    profile_revision_id:
        profile.revisionId,

    inherited_qualifications:
        profile.inheritedQualifications,

    inherited_credentials:
        profile.inheritedCredentials,

    inherited_documents:
        profile.inheritedDocuments,

    profile_publication_required:
        true

},
                    ipAddress
                },
                db
            );


     return {

    expert,

    user,

    profile,

    invitation,

    otp

};

        });

    } catch (error) {

        throw mapProvisioningError(error);

    }


    // ============================================
    // DELIVER EMAIL ONLY AFTER SUCCESSFUL COMMIT
    // ============================================

  const deliveryResult =
    await deliverInvitation(
        result,
        sendInvitation
    );

return {

    ...deliveryResult,

    profileInitialized:
        true,

    profileId:
        result.profile.profileId,

    profileRevisionId:
        result.profile.revisionId,

    profilePublicationStatus:
        result.profile.publicationStatus,

    profilePublicationRequired:
        true,

    inheritedQualifications:
        result.profile.inheritedQualifications,

    inheritedCredentials:
        result.profile.inheritedCredentials,

    inheritedDocuments:
        result.profile.inheritedDocuments

};

};


// ============================================
// RESTART STALE EXPERT ONBOARDING
// ============================================

const restartStaleExpertOnboarding = async (
    expert,
    user,
    db
) => {

    assertExpertEligibility(user);

    if (
        expert.onboarding_status !== "otp_verified"
    ) {
        throw new AppError(
            "Expert onboarding cannot be restarted",
            409
        );
    }

    if (
        emailIdentityVersionsMatch(
            expert.verified_email_version,
            user.email_identity_version
        )
    ) {
        throw new AppError(
            "The existing expert email verification is still valid",
            409
        );
    }

    // Revoke outstanding invitations.

    await revokePendingInvitationsByExpertId(
        expert.expert_id,
        db
    );

    // Invalidate all previous password setup tokens.

    await invalidateExpertChallenges(
        expert.expert_id,
        "password_setup",
        db
    );

    // Reset OTP verification while preserving
    // the expert's existing identity and profile.

    const resetExpert =
        await resetExpertOnboarding(
            expert.expert_id,
            user.email_identity_version,
            db
        );

    if (!resetExpert) {
        throw new AppError(
            "Unable to restart expert onboarding",
            409
        );
    }

    return resetExpert;
};
// ============================================
// RESEND EXPERT INVITATION
// ============================================


// ============================================
// RESEND EXPERT INVITATION
// SUPPORTS STALE ONBOARDING RECOVERY
// ============================================

export const resendExpertInvitation = async (
    {
        adminUserId,
        expertId,
        ipAddress = null
    },
    {
        sendInvitation = sendExpertInvitationEmail
    } = {}
) => {

    const result = await withTransaction(async (db) => {

        let expert =
            await lockExpertById(
                expertId,
                db
            );

        if (!expert) {
            throw new AppError(
                "Expert account not found",
                404
            );
        }

        // Only incomplete onboarding can be restarted.

        if (
            ![
                "invited",
                "otp_verified"
            ].includes(expert.onboarding_status)
        ) {
            throw new AppError(
                "Expert onboarding cannot be restarted",
                409
            );
        }

        const user =
            await lockUserIdentityById(
                expert.user_id,
                db
            );

              assertExpertEligibility(user);

        await assertExpertProvisioningAuthorization(
            expert.expert_id,
            db
        );

        const previousOnboardingStatus =
            expert.onboarding_status;

        const requiresRestart =
            expert.onboarding_status === "otp_verified" &&
            !emailIdentityVersionsMatch(
                expert.verified_email_version,
                user.email_identity_version
            );

        // A valid OTP-verified expert should use
        // the password setup resend workflow.

        if (
            expert.onboarding_status === "otp_verified" &&
            !requiresRestart
        ) {
            throw new AppError(
                "Expert is awaiting password setup",
                409
            );
        }

        const history =
            await getInvitationHistoryByExpertId(
                expertId,
                {
                    limit: 1,
                    offset: 0
                },
                db
            );

        const latestInvitation = history[0];

        // Preserve the invitation resend cooldown.

        if (latestInvitation) {

            const remainingSeconds =
                await getDatabaseResendCooldown(
                    latestInvitation.created_at,
                    db
                );

            if (remainingSeconds > 0) {
                throw new AppError(
                    `Please wait ${remainingSeconds} seconds before resending`,
                    429
                );
            }
        }

        // Also enforce the setup email cooldown
        // when restarting verified onboarding.

        if (requiresRestart) {

            const latestChallenge =
                await findLatestExpertChallenge(
                    expertId,
                    "password_setup",
                    db
                );

            if (latestChallenge) {

                const remainingSeconds =
                    await getDatabaseResendCooldown(
                        latestChallenge.created_at,
                        db
                    );

                if (remainingSeconds > 0) {
                    throw new AppError(
                        `Please wait ${remainingSeconds} seconds before restarting onboarding`,
                        429
                    );
                }
            }

           expert =
    await restartStaleExpertOnboarding(
        expert,
        user,
        db
    );


// ============================================
// RECORD ONBOARDING RESTART AUDIT
// ============================================

await createBookingAuditLog(
    {
        adminId: adminUserId,

        action:
            BOOKING_AUDIT_ACTIONS.ONBOARDING_RESTARTED,

        targetType:
            BOOKING_AUDIT_TARGETS.EXPERT,

        targetId:
            expert.expert_id,

        reason:
            "Previously verified email identity is no longer current",

        oldValue: {
            onboarding_status:
                previousOnboardingStatus
        },

        newValue: {
            onboarding_status:
                expert.onboarding_status,

            is_listed:
                expert.is_listed
        },

        metadata: {
            expert_id:
                expert.expert_id,

            linked_user_id:
                expert.user_id,

            restart_reason:
                "email_identity_changed",

            previous_invitation_id:
                latestInvitation?.invitation_id ?? null,

            previous_setup_challenge_id:
                latestChallenge?.challenge_id ?? null,

            previous_setup_tokens_invalidated:
                true
        },

        ipAddress
    },
    db
);
        }

       // Ensure no other pending invitation remains.

const revokedInvitationCount =
    await revokePendingInvitationsByExpertId(
        expertId,
        db
    );

        const {
            invitation,
            otp
        } = await issueInvitation({
            expertId,
            adminUserId,

            emailIdentityVersion:
                user.email_identity_version,

            db
        });

       // ============================================
// RECORD INVITATION RESEND AUDIT
// ============================================

await createBookingAuditLog(
    {
        adminId: adminUserId,

        action:
            BOOKING_AUDIT_ACTIONS.INVITATION_RESENT,

        targetType:
            BOOKING_AUDIT_TARGETS.INVITATION,

        targetId:
            invitation.invitation_id,

        reason:
            "Expert invitation reissued",

        oldValue: latestInvitation
            ? {
                invitation_id:
                    latestInvitation.invitation_id,

                invitation_status:
                    latestInvitation.status,

                onboarding_status:
                    previousOnboardingStatus
            }
            : null,

        newValue: {
            invitation_status:
                invitation.status,

            onboarding_status:
                expert.onboarding_status
        },

        metadata: {
            expert_id:
                expert.expert_id,

            previous_invitation_id:
                latestInvitation?.invitation_id ?? null,

            new_invitation_id:
                invitation.invitation_id,

            pending_invitations_revoked_before_issue:
                revokedInvitationCount,

            onboarding_restarted:
                requiresRestart,

            expires_at:
                invitation.expires_at
        },

        ipAddress
    },
    db
);

return {
    expert,
    user,
    invitation,
    otp,

    onboardingRestarted:
        requiresRestart
};
    });

    // Deliver the email only after commit.

    const deliveryResult =
        await deliverInvitation(
            result,
            sendInvitation
        );

    return {
        ...deliveryResult,

        onboardingRestarted:
            result.onboardingRestarted
    };
};


// ============================================
// OTP VERIFICATION CONFIGURATION
// ============================================

const OTP_VERIFICATION_CONFIG = Object.freeze({
    USERNAME_ASSIGNMENT_ATTEMPTS: 5,
    PASSWORD_SETUP_CHALLENGE: "password_setup"
});

// ============================================
// VALIDATE INVITATION STATE
// ============================================

export const getInvitationVerificationError = (
    invitation,
    currentTime = Date.now()
) => {
    if (!invitation) {
        return new AppError(
            "Invalid or expired invitation",
            400
        );
    }

    if (
        invitation.attempt_count >=
        invitation.max_attempts
    ) {
        return new AppError(
            "Maximum OTP attempts exceeded. Request a new invitation.",
            429
        );
    }

    if (invitation.status !== "pending") {
        return new AppError(
            "Invalid or expired invitation",
            400
        );
    }

    const expiresAt =
        new Date(invitation.expires_at).getTime();

    if (
        !Number.isFinite(expiresAt) ||
        expiresAt <= currentTime
    ) {
        return new AppError(
            "Invitation has expired. Request a new invitation.",
            400
        );
    }

    return null;
};

// ============================================
// ASSIGN UNIQUE EXPERT USERNAME
// ============================================

// ============================================
// ASSIGN OR PRESERVE EXPERT USERNAME
// ============================================

const assignExpertUsername = async (
    expert,
    emailIdentityVersion,
    db
) => {

    // Preserve the previously assigned username
    // during onboarding recovery.

    if (expert.expert_username) {

        const updatedExpert =
            await markExpertOtpVerified(
                expert.expert_id,
                expert.expert_username,
                emailIdentityVersion,
                db
            );

        if (!updatedExpert) {
            throw new AppError(
                "Expert onboarding state has changed",
                409
            );
        }

        return updatedExpert;
    }

    // Generate a username for first-time onboarding.

    for (
        let attempt = 0;
        attempt <
            OTP_VERIFICATION_CONFIG
                .USERNAME_ASSIGNMENT_ATTEMPTS;
        attempt++
    ) {
        const username =
            await generateUniqueExpertUsername(
                expert.display_name,
                db
            );

        await db.query(
            "SAVEPOINT expert_username_assignment"
        );

        try {
            const updatedExpert =
                await markExpertOtpVerified(
                    expert.expert_id,
                    username,
                    emailIdentityVersion,
                    db
                );

            if (!updatedExpert) {
                throw new AppError(
                    "Expert onboarding state has changed",
                    409
                );
            }

            await db.query(
                "RELEASE SAVEPOINT expert_username_assignment"
            );

            return updatedExpert;

        } catch (error) {

            await db.query(
                "ROLLBACK TO SAVEPOINT expert_username_assignment"
            );

            await db.query(
                "RELEASE SAVEPOINT expert_username_assignment"
            );

            const isUsernameCollision =
                error.code === "23505" &&
                [
                    "booking_experts_expert_username_key",
                    "idx_booking_expert_username_lower"
                ].includes(error.constraint);

            if (!isUsernameCollision) {
                throw error;
            }
        }
    }

    throw new AppError(
        "Unable to assign an Expert User ID. Please try again.",
        503
    );
};

// ============================================
// CREATE PASSWORD SETUP CHALLENGE
// ============================================

// ============================================
// CREATE PASSWORD SETUP CHALLENGE
// ============================================

const issuePasswordSetupChallenge = async (
    expert,
    user,
    db
) => {
    assertVerifiedExpertIdentity(
        expert,
        user
    );

    if (
        expert.onboarding_status !== "otp_verified"
    ) {
        throw new AppError(
            "Expert is not awaiting password setup",
            409
        );
    }

    const challengeType =
        OTP_VERIFICATION_CONFIG
            .PASSWORD_SETUP_CHALLENGE;

    await invalidateExpertChallenges(
        expert.expert_id,
        challengeType,
        db
    );

    const challenge =
        createPasswordSetupChallenge();

    const record = await createAuthChallenge({
        expertId: expert.expert_id,

        challengeHash: challenge.tokenHash,

        challengeType,

        emailIdentityVersion:
            user.email_identity_version,

        expiryMinutes:
            BOOKING_OTP_CONFIG
                .SETUP_TOKEN_EXPIRY_MINUTES

    }, db);

    return {
        challengeId: record.challenge_id,
        setupToken: challenge.token,
        expiresAt: record.expires_at
    };
};

// ============================================
// DELIVER ACCOUNT SETUP EMAIL
// ============================================


const deliverAccountSetup = async (
    {
        expert,
        user,
        challenge
    },
    sendSetup = sendExpertAccountSetupEmail
) => {

    const delivery =
        await deliverOnboardingEmail({

            sendEmail:
                sendSetup,

            referenceId:
                challenge.challengeId,

            emailPurpose:
                "expert_account_setup",

            payload: {

                userId:
                    expert.user_id,

                recipientEmail:
                    user.email,

                displayName:
                    expert.display_name,

                expertUsername:
                    expert.expert_username,

                setupToken:
                    challenge.setupToken

            }

        });

    return {

        verified:
            true,

        onboardingStatus:
            expert.onboarding_status,

        expiresAt:
            challenge.expiresAt,

        passwordSetupRequired:
            true,

        ...delivery,

        recoveryAction:
            delivery.emailRecoveryRequired
                ? "request_admin_setup_resend"
                : null,

        message:
            delivery.emailSent
                ? "Email verified. Password setup email accepted for delivery."
                : "Email verified successfully. Contact an administrator to resend the password setup email if it does not arrive."

    };

};


// ============================================
// VERIFY EXPERT INVITATION
// ============================================


export const verifyExpertInvitation = async (
    {
        invitationId,
        otp
    },
    {
        sendSetup = sendExpertAccountSetupEmail
    } = {}
) => {
    if (!isValidOtpFormat(otp)) {
        throw new AppError(
            "Invalid OTP format",
            400
        );
    }

    const result = await withTransaction(
        async (db) => {

            const invitationMetadata =
                await findInvitationById(
                    invitationId,
                    db
                );

            if (!invitationMetadata) {
                throw new AppError(
                    "Invalid or expired invitation",
                    400
                );
            }

            // Lock the existing expert first.

            const expert = await lockExpertById(
                invitationMetadata.expert_id,
                db
            );

            if (
                !expert ||
                expert.onboarding_status !== "invited"
            ) {
                throw new AppError(
                    "Invalid or expired invitation",
                    400
                );
            }

            // Lock the underlying user identity.

            const user =
                await lockUserIdentityById(
                    expert.user_id,
                    db
                );

            // Lock the invitation after the expert
            // and underlying user.

            const invitation =
                await lockInvitationForVerification(
                    invitationId,
                    db
                );

            const databaseTime =
                await getDatabaseTime(db);

            const stateError =
                getInvitationVerificationError(
                    invitation,
                    databaseTime
                );

            if (stateError) {
                if (
                    invitation?.status === "pending" &&
                    new Date(invitation.expires_at)
                        .getTime() <= databaseTime
                ) {
                    await expireInvitation(
                        invitationId,
                        db
                    );
                }

                return {
                    verificationError: stateError
                };
            }

            // Reject invitations issued for a
            // previous email identity.

            const identityMatches =
                emailIdentityVersionsMatch(
                    invitation.email_identity_version,
                    user?.email_identity_version
                );

            if (!identityMatches) {
                await revokeInvitation(
                    invitationId,
                    db
                );

                // Return the error so revocation
                // commits before the error is thrown.

                return {
                    verificationError: new AppError(
                        "Invalid or expired invitation. Request a new invitation.",
                        400
                    )
                };
            }

                    assertExpertEligibility(user);

            await assertExpertProvisioningAuthorization(
                expert.expert_id,
                db
            );

            // Verify OTP using constant-time comparison.

            const otpMatches = verifyBookingOtp(
                otp,
                invitation.otp_hash,
                expert.expert_id
            );

            if (!otpMatches) {
                const updatedInvitation =
                    await incrementInvitationAttempts(
                        invitationId,
                        db
                    );

                if (!updatedInvitation) {
                    return {
                        verificationError: new AppError(
                            "Invalid or expired invitation",
                            400
                        )
                    };
                }

                const attemptsExhausted =
                    updatedInvitation.attempt_count >=
                    updatedInvitation.max_attempts;

                return {
                    verificationError: new AppError(
                        attemptsExhausted
                            ? "Maximum OTP attempts exceeded. Request a new invitation."
                            : "Incorrect verification code",
                        attemptsExhausted ? 429 : 400
                    )
                };
            }

            const updatedExpert =
                await assignExpertUsername(
                    expert,
                    user.email_identity_version,
                    db
                );

            const verifiedInvitation =
                await markInvitationVerified(
                    invitationId,
                    db
                );

            if (!verifiedInvitation) {
                throw new AppError(
                    "Invalid or expired invitation",
                    400
                );
            }

           const challenge =
    await issuePasswordSetupChallenge(
        updatedExpert,
        user,
        db
    );

            return {
                expert: updatedExpert,
                user,
                challenge
            };
        }
    );

    // Transaction has committed.

    if (result.verificationError) {
        throw result.verificationError;
    }

   return {
    verified: true,

    onboardingStatus:
        result.expert.onboarding_status,

    expertUsername:
        result.expert.expert_username,

    setupToken:
        result.challenge.setupToken,

    expiresAt:
        result.challenge.expiresAt,

    passwordSetupRequired: true,

    message:
        "Email verified. Create your expert password."
};
};


// ============================================
// ADMIN RESEND PASSWORD SETUP EMAIL
// ============================================


// ============================================
// ADMIN RESEND PASSWORD SETUP EMAIL
// ============================================

export const resendExpertAccountSetup = async (
    {
        adminUserId,
        expertId,
        ipAddress = null
    },
    {
        sendSetup = sendExpertAccountSetupEmail
    } = {}
) => {
    const result = await withTransaction(
        async (db) => {

            const expert = await lockExpertById(
                expertId,
                db
            );

            if (!expert) {
                throw new AppError(
                    "Expert account not found",
                    404
                );
            }

            if (
                expert.onboarding_status !==
                    "otp_verified" ||
                !expert.expert_username
            ) {
                throw new AppError(
                    "Expert is not awaiting password setup",
                    409
                );
            }

            // Lock the current Unwind identity.

            const user =
                await lockUserIdentityById(
                    expert.user_id,
                    db
                );

                          // Reject stale OTP verification.

            assertVerifiedExpertIdentity(
                expert,
                user
            );

            await assertExpertProvisioningAuthorization(
                expert.expert_id,
                db
            );

            const latestChallenge =
                await findLatestExpertChallenge(
                    expertId,
                    "password_setup",
                    db
                );

            if (latestChallenge) {
                const remainingSeconds =
                    await getDatabaseResendCooldown(
                        latestChallenge.created_at,
                        db
                    );

                if (remainingSeconds > 0) {
                    throw new AppError(
                        `Please wait ${remainingSeconds} seconds before resending`,
                        429
                    );
                }
            }

            const challenge =
    await issuePasswordSetupChallenge(
        expert,
        user,
        db
    );


// ============================================
// RECORD PASSWORD SETUP REISSUE AUDIT
// ============================================

await createBookingAuditLog(
    {
        adminId: adminUserId,

        action:
            BOOKING_AUDIT_ACTIONS.SETUP_EMAIL_RESENT,

        targetType:
            BOOKING_AUDIT_TARGETS.EXPERT,

        targetId:
            expert.expert_id,

        reason:
            "Expert password setup link reissued",

        oldValue: {
            onboarding_status:
                expert.onboarding_status,

            previous_challenge_id:
                latestChallenge?.challenge_id ?? null
        },

        newValue: {
            onboarding_status:
                expert.onboarding_status,

            new_challenge_id:
                challenge.challengeId
        },

        metadata: {
            expert_id:
                expert.expert_id,

            linked_user_id:
                expert.user_id,

            challenge_type:
                "password_setup",

            previous_setup_tokens_invalidated:
                true,

            expires_at:
                challenge.expiresAt
        },

        ipAddress
    },
    db
);

return {
    expert,
    user,
    challenge
};
        }
    );

    return deliverAccountSetup(
        result,
        sendSetup
    );
};


// ============================================
// PASSWORD SETUP CONFIGURATION
// ============================================

const PASSWORD_SETUP_CONFIG = Object.freeze({
    CHALLENGE_TYPE: "password_setup",
    REQUIRED_STATUS: "otp_verified",
    ACTIVATED_STATUS: "active"
});


// ============================================
// VALIDATE PASSWORD SETUP INPUT
// ============================================

export const validatePasswordSetupInput = (input) => {
    const result =
        setupExpertPasswordSchema.safeParse(input);

    if (!result.success) {
        const message =
            result.error.issues[0]?.message ||
            "Invalid password setup request";

        throw new AppError(message, 400);
    }

    const {
        setupToken,
        password
    } = result.data;

    // Enforce the exact token format generated
    // by our cryptographic utility.

    if (!/^[A-Za-z0-9_-]{43}$/.test(setupToken)) {
        throw new AppError(
            "Invalid password setup token",
            400
        );
    }

    return {
        setupToken,
        password
    };
};


// ============================================
// VALIDATE EXPERT ACTIVATION STATE
// ============================================

export const assertExpertActivationState = (
    expert
) => {
    if (!expert) {
        throw new AppError(
            "Invalid or expired password setup request",
            400
        );
    }

    if (
        expert.onboarding_status !==
        PASSWORD_SETUP_CONFIG.REQUIRED_STATUS
    ) {
        throw new AppError(
            "Expert account is not awaiting password setup",
            409
        );
    }

    if (
        typeof expert.expert_username !== "string" ||
        !expert.expert_username.trim()
    ) {
        throw new AppError(
            "Expert User ID has not been assigned",
            409
        );
    }
};


// ============================================
// SETUP EXPERT PASSWORD
// ============================================

// ============================================
// SETUP EXPERT PASSWORD
// ============================================

export const setupExpertPassword = async (
    input
) => {
    const {
        setupToken,
        password
    } = validatePasswordSetupInput(input);

    const challengeHash =
        hashPasswordSetupToken(setupToken);

    const challengeType =
        PASSWORD_SETUP_CONFIG.CHALLENGE_TYPE;

    // Preliminary lookup avoids expensive bcrypt
    // operations for invalid or expired tokens.

    const challengeMetadata =
        await findActiveAuthChallenge(
            challengeHash,
            challengeType
        );

    if (
        !challengeMetadata ||
        !challengeMetadata.expert_id ||
        !emailIdentityVersionsMatch(
            challengeMetadata.email_identity_version,
            challengeMetadata.email_identity_version
        )
    ) {
        throw new AppError(
            "Invalid or expired password setup link",
            400
        );
    }

    // Hash outside the transaction.

    const passwordHash =
        await createPasswordHash(password);

    const activatedExpert = await withTransaction(
        async (db) => {

            // Lock order:
            // Expert -> User -> Challenge

            const expert = await lockExpertById(
                challengeMetadata.expert_id,
                db
            );

            assertExpertActivationState(expert);

            // Lock the underlying Unwind identity.

            const user =
                await lockUserIdentityById(
                    expert.user_id,
                    db
                );

            assertExpertEligibility(user);

            // Revalidate the challenge after
            // acquiring the expert and user locks.

            const challenge =
                await lockActiveAuthChallenge(
                    challengeHash,
                    challengeType,
                    db
                );

            if (
                !challenge ||
                challenge.expert_id !== expert.expert_id
            ) {
                throw new AppError(
                    "Invalid or expired password setup link",
                    400
                );
            }

                    // Verify the OTP-verified identity.

            assertVerifiedExpertIdentity(
                expert,
                user
            );

            await assertExpertProvisioningAuthorization(
                expert.expert_id,
                db
            );

            // Verify the setup token identity.

            if (
                !emailIdentityVersionsMatch(
                    challenge.email_identity_version,
                    user.email_identity_version
                )
            ) {
                throw new AppError(
                    "Invalid or expired password setup link",
                    400
                );
            }

            // Consume the token only after all
            // identity checks have succeeded.

            const consumedChallenge =
                await consumeAuthChallenge(
                    challenge.challenge_id,
                    challengeType,
                    db
                );

            if (!consumedChallenge) {
                throw new AppError(
                    "Invalid or expired password setup link",
                    400
                );
            }

            // Activate the expert account.

            const updatedExpert =
                await activateExpertAccount(
                    expert.expert_id,
                    passwordHash,
                    user.email_identity_version,
                    db
                );

            if (
                !updatedExpert ||
                updatedExpert.onboarding_status !==
                    PASSWORD_SETUP_CONFIG.ACTIVATED_STATUS
            ) {
                throw new AppError(
                    "Unable to activate expert account",
                    409
                );
            }

            // Invalidate all remaining setup tokens.

            await invalidateExpertChallenges(
                expert.expert_id,
                challengeType,
                db
            );

            await db.query(`
    UPDATE public.booking_expert_onboarding_workflows

    SET
        status = 'completed',
        completed_at = clock_timestamp(),
        failure_code = NULL,
        updated_at = clock_timestamp()

    WHERE expert_id = $1::uuid
      AND status = 'invitation_issued'
`, [updatedExpert.expert_id]);

            return updatedExpert;
        }
    );

    // Send welcome email after successful activation.
    
    return {
        success: true,

        expertId:
            activatedExpert.expert_id,

        expertUsername:
            activatedExpert.expert_username,

        displayName:
            activatedExpert.display_name,

        onboardingStatus:
            activatedExpert.onboarding_status,

       isListed:
    activatedExpert.is_listed,

profileInitialized:
    true,

profilePublicationRequired:
    true,

message:
    "Expert account activated successfully. Complete your professional profile and submit it for publication review."
    };
};
// ============================================
// ADMIN REVOKE EXPERT INVITATION
// ============================================

export const revokeExpertInvitation = async ({
    adminUserId,
    invitationId,
    ipAddress = null
}) => {

    const result = await withTransaction(
        async (db) => {

            // Resolve invitation metadata.

            const metadata =
                await findInvitationById(
                    invitationId,
                    db
                );

            if (!metadata) {
                throw new AppError(
                    "Expert invitation not found",
                    404
                );
            }

            // Maintain consistent lock order:
            // Expert -> User -> Invitation

            const expert =
                await lockExpertById(
                    metadata.expert_id,
                    db
                );

            if (!expert) {
                throw new AppError(
                    "Expert account not found",
                    404
                );
            }

            if (
                expert.onboarding_status !== "invited"
            ) {
                throw new AppError(
                    "Invitation cannot be revoked in the current expert onboarding state",
                    409
                );
            }

            const user =
                await lockUserIdentityById(
                    expert.user_id,
                    db
                );

            if (!user) {
                throw new AppError(
                    "Linked Unwind account not found",
                    404
                );
            }

            // Lock the invitation after the
            // expert and underlying user.

            const invitation =
                await lockInvitationForVerification(
                    invitationId,
                    db
                );

            if (
                !invitation ||
                invitation.expert_id !== expert.expert_id
            ) {
                throw new AppError(
                    "Expert invitation not found",
                    404
                );
            }

            // Only pending invitations can be revoked.

            if (invitation.status !== "pending") {
                throw new AppError(
                    "Only pending invitations can be revoked",
                    409
                );
            }

            // Persist expiration if the invitation
            // has already exceeded its validity.

            const databaseTime =
                await getDatabaseTime(db);

            if (
                new Date(invitation.expires_at)
                    .getTime() <= databaseTime
            ) {
                await expireInvitation(
                    invitationId,
                    db
                );

                return {
                    revocationError: new AppError(
                        "Invitation has already expired",
                        409
                    )
                };
            }

            // Atomically revoke the invitation.

           const revokedInvitation =
    await revokeActiveInvitation(
        invitationId,
        db
    );

if (!revokedInvitation) {

    // Handle invitations that expired between
    // initial validation and the revocation query.

    const expiredInvitation =
        await expireInvitation(
            invitationId,
            db
        );

    if (expiredInvitation) {
        return {
            revocationError: new AppError(
                "Invitation has already expired",
                409
            )
        };
    }

    throw new AppError(
        "Unable to revoke expert invitation",
        409
    );
}
// ============================================
// RECORD INVITATION REVOCATION AUDIT
// ============================================

await createBookingAuditLog(
    {
        adminId: adminUserId,

        action:
            BOOKING_AUDIT_ACTIONS.INVITATION_REVOKED,

        targetType:
            BOOKING_AUDIT_TARGETS.INVITATION,

        targetId:
            revokedInvitation.invitation_id,

        reason:
            "Expert invitation revoked by administrator",

        oldValue: {
            invitation_status:
                invitation.status,

            onboarding_status:
                expert.onboarding_status
        },

        newValue: {
            invitation_status:
                revokedInvitation.status,

            onboarding_status:
                expert.onboarding_status
        },

        metadata: {
            expert_id:
                expert.expert_id,

            linked_user_id:
                expert.user_id,

            invitation_id:
                revokedInvitation.invitation_id,

            attempt_count:
                invitation.attempt_count,

            expires_at:
                invitation.expires_at
        },

        ipAddress
    },
    db
);
            return {
                expertId: expert.expert_id,

                invitationId:
                    revokedInvitation.invitation_id,

                invitationStatus:
                    revokedInvitation.status,

                onboardingStatus:
                    expert.onboarding_status,

                revoked: true
            };
        }
    );

    // Throw after commit so any expiration
    // update remains persisted.

    if (result.revocationError) {
        throw result.revocationError;
    }

    return result;
};

// ============================================
// PROCESS SCHEDULED EXPERT ONBOARDING
// ============================================

export const processScheduledExpertOnboarding = async (
    workflowId
) => {

    const result = await withTransaction(async db => {

        const metadataResult = await db.query(`
            SELECT expert_id, user_id
            FROM public.booking_expert_onboarding_workflows
            WHERE workflow_id = $1::uuid
        `, [workflowId]);

        const metadata = metadataResult.rows[0];

        if (!metadata) {
            return null;
        }

        // Preserve existing expert -> user lock order.

        const expert = await lockExpertById(
            metadata.expert_id,
            db
        );

        const user = await lockUserIdentityById(
            metadata.user_id,
            db
        );

        const workflowResult = await db.query(`
            SELECT *,
                (
                    scheduled_at <= clock_timestamp()
                    AND (
                        next_attempt_at IS NULL
                        OR next_attempt_at <= clock_timestamp()
                    )
                ) AS ready_for_processing

            FROM public.booking_expert_onboarding_workflows

            WHERE workflow_id = $1::uuid

            FOR UPDATE
        `, [workflowId]);

        const workflow = workflowResult.rows[0];

        if (
            !workflow ||
            workflow.status !== "scheduled" ||
            !workflow.confirmed_at ||
            !workflow.ready_for_processing
        ) {
            return null;
        }

        // Revalidate eligibility at execution time.

        if (
            !expert ||
            !user ||
            expert.user_id !== workflow.user_id ||
            expert.onboarding_status !== "invited" ||
            user.account_status !== "active" ||
            user.email_verified !== true ||
            !emailIdentityVersionsMatch(
                String(workflow.email_identity_version),
                String(user.email_identity_version)
            )
        ) {

            await db.query(`
                UPDATE public.booking_expert_onboarding_workflows

                SET
                    status = 'cancelled',
                    failure_code = 'IDENTITY_OR_ELIGIBILITY_CHANGED',
                    updated_at = clock_timestamp()

                WHERE workflow_id = $1::uuid
            `, [workflowId]);

            return null;
        }

        const authorization = await db.query(`
            SELECT public.booking_has_valid_expert_authorization(
                $1::uuid
            ) AS authorized
        `, [expert.expert_id]);

        if (!authorization.rows[0]?.authorized) {

            await db.query(`
                UPDATE public.booking_expert_onboarding_workflows

                SET
                    status = 'cancelled',
                    failure_code = 'AUTHORIZATION_INVALID',
                    updated_at = clock_timestamp()

                WHERE workflow_id = $1::uuid
            `, [workflowId]);

            return null;
        }

        // Claim the workflow inside the transaction.

        await db.query(`
            UPDATE public.booking_expert_onboarding_workflows

            SET
                status = 'processing',
                processing_started_at = clock_timestamp(),
                attempt_count = attempt_count + 1,
                failure_code = NULL,
                updated_at = clock_timestamp()

            WHERE workflow_id = $1::uuid
        `, [workflowId]);

        // Generate OTP only when onboarding is due.

        const {
            invitation,
            otp
        } = await issueInvitation({

            expertId:
                expert.expert_id,

            adminUserId:
                workflow.approved_by,

            emailIdentityVersion:
                user.email_identity_version,

            db
        });

        if (!invitation) {
            throw new AppError(
                "Unable to issue scheduled invitation",
                500
            );
        }

        await db.query(`
            UPDATE public.booking_expert_onboarding_workflows

            SET
                status = 'invitation_issued',
                invitation_id = $2::uuid,
                invitation_email_status = 'pending',
                processing_started_at = NULL,
                next_attempt_at = NULL,
                updated_at = clock_timestamp()

            WHERE workflow_id = $1::uuid
        `, [
            workflowId,
            invitation.invitation_id
        ]);

        await createBookingAuditLog({

            adminId:
                workflow.approved_by,

            action:
                BOOKING_AUDIT_ACTIONS.EXPERT_INVITED,

            targetType:
                BOOKING_AUDIT_TARGETS.EXPERT,

            targetId:
                expert.expert_id,

            reason:
                "Scheduled onboarding issued following participation confirmation",

            oldValue: {
                workflow_status: "scheduled"
            },

            newValue: {
                workflow_status: "invitation_issued",
                invitation_id: invitation.invitation_id
            },

            metadata: {
                workflow_id: workflowId,
                application_id: workflow.application_id,
                confirmed_at: workflow.confirmed_at,
                scheduled_at: workflow.scheduled_at,
                execution_source: "onboarding_worker"
            },

            ipAddress: null

        }, db);

        return {
            expert,
            user,
            invitation,
            otp
        };
    });

    if (!result) {
        return null;
    }

    // Never send an OTP before the transaction commits.

    const delivery = await deliverInvitation(result);

    const emailStatus = delivery.emailSent
        ? "sent"
        : ["failed", "not_sent"].includes(
            delivery.emailDeliveryStatus
        )
            ? "failed"
            : "unknown";

    await pool.query(`
        UPDATE public.booking_expert_onboarding_workflows

        SET
            invitation_email_status = $3,
            failure_code = CASE
                WHEN $3 = 'sent' THEN NULL
                ELSE 'INVITATION_EMAIL_RECOVERY_REQUIRED'
            END,
            updated_at = clock_timestamp()

        WHERE workflow_id = $1::uuid
          AND invitation_id = $2::uuid
          AND invitation_email_status = 'pending'
    `, [
        workflowId,
        result.invitation.invitation_id,
        emailStatus
    ]);

    return {
        workflowId,
        invitationId:
            result.invitation.invitation_id,
        emailSent:
            delivery.emailSent,
        emailDeliveryStatus:
            emailStatus
    };
};