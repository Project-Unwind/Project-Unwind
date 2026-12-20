import {
    inviteExpert,
    resendExpertInvitation,
    resendExpertAccountSetup,
    revokeExpertInvitation
} from "../../services/booking/onboarding.service.js";

import AppError from "../../utils/AppError.js";


// ============================================
// REQUIRE AUTHENTICATED ADMIN
// ============================================

const getAdminUserId = (req) => {
    if (!req.user?.user_id) {
        throw new AppError(
            "Authentication required",
            401
        );
    }

    if (req.user.role !== "admin") {
        throw new AppError(
            "Administrator access required",
            403
        );
    }

    return req.user.user_id;
};


// ============================================
// INVITE NEW EXPERT
// ============================================

// ============================================
// PROVISION AND INVITE AUTHORIZED EXPERT
// ============================================

export async function createExpertInvitation(
    req,
    res,
    next
) {

    try {

        const adminUserId =
            getAdminUserId(req);


        const adminSessionId =
            req.adminAccess?.session_id;


        if (
            !adminSessionId ||
            req.adminAccess?.admin_id !== adminUserId
        ) {

            throw new AppError(
                "A valid administrator session is required",
                403
            );

        }


        const {
            grantId
        } = req.body;


        const result = await inviteExpert({

            adminUserId,

            adminSessionId,

            grantId,

            ipAddress:
                req.ip || null

        });


        return res.status(201).json({

            success: true,

            message: result.emailSent

                ? "Expert provisioned and invitation sent successfully"

                : "Expert provisioned successfully, but email delivery failed. Please resend the invitation.",

            data: {

                expertId:
                    result.expertId,

                invitationId:
                    result.invitationId,

                displayName:
                    result.displayName,

                onboardingStatus:
                    result.onboardingStatus,

                expiresAt:
                    result.expiresAt,

                emailSent:
                    result.emailSent

            }

        });

    } catch (error) {

        next(error);

    }

}


// ============================================
// RESEND EXPERT INVITATION
// ============================================

export async function resendInvitation(
    req,
    res,
    next
) {
    try {
        const adminUserId = getAdminUserId(req);

        const { expertId } = req.params;

       const result = await resendExpertInvitation({
    adminUserId,
    expertId,
    ipAddress: req.ip || null
});

        let message;

        if (!result.emailSent) {
            message =
                "New invitation created, but email delivery failed.";
        } else if (result.onboardingRestarted) {
            message =
                "Expert onboarding restarted and a new invitation sent successfully.";
        } else {
            message =
                "Expert invitation resent successfully";
        }

        return res.status(200).json({
            success: true,
            message,

            data: {
                expertId: result.expertId,
                invitationId: result.invitationId,
                displayName: result.displayName,
                onboardingStatus:
                    result.onboardingStatus,
                onboardingRestarted:
                    result.onboardingRestarted,
                expiresAt: result.expiresAt,
                emailSent: result.emailSent
            }
        });

    } catch (error) {
        next(error);
    }
}


// ============================================
// RESEND EXPERT PASSWORD SETUP EMAIL
// ============================================

export async function resendAccountSetup(
    req,
    res,
    next
) {
    try {
        const adminUserId =
            getAdminUserId(req);

        const { expertId } = req.params;

        const result =
            await resendExpertAccountSetup({
                adminUserId,
                expertId,
                ipAddress: req.ip || null
            });

        return res.status(200).json({
            success: true,

            message: result.emailSent
                ? "Password setup email resent successfully"
                : "New password setup link generated, but email delivery failed.",

            data: {
                expertId,

                verified:
                    result.verified,

                onboardingStatus:
                    result.onboardingStatus,

                emailSent:
                    result.emailSent
            }
        });

    } catch (error) {
        next(error);
    }
}

// ============================================
// ADMIN REVOKE EXPERT INVITATION
// ============================================

export async function revokeInvitation(
    req,
    res,
    next
) {
    try {
        const adminUserId =
            getAdminUserId(req);

        const { invitationId } = req.params;

        const result =
            await revokeExpertInvitation({
                adminUserId,
                invitationId,
                ipAddress: req.ip || null
            });

        return res.status(200).json({
            success: true,

            message:
                "Expert invitation revoked successfully",

            data: {
                expertId:
                    result.expertId,

                invitationId:
                    result.invitationId,

                invitationStatus:
                    result.invitationStatus,

                onboardingStatus:
                    result.onboardingStatus,

                revoked:
                    result.revoked
            }
        });

    } catch (error) {
        next(error);
    }
}