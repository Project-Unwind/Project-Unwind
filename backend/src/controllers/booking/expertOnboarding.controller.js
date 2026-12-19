import {
    verifyExpertInvitation,
    setupExpertPassword
} from "../../services/booking/onboarding.service.js";

import {
    processScheduledExpertOnboarding
} from "../../services/booking/onboarding.service.js";
import {
    confirmExpertParticipation
} from "../../services/booking/expertOnboardingWorkflow.service.js";


// ============================================
// VERIFY EXPERT INVITATION OTP
// ============================================

export async function verifyInvitationOTP(
    req,
    res,
    next
) {
    try {

        const {
            invitationId,
            otp
        } = req.body;

        const result =
            await verifyExpertInvitation({
                invitationId,
                otp
            });

        res.setHeader(
            "Cache-Control",
            "no-store"
        );

        return res.status(200).json({
            success: true,

            message:
                "Email verified. Create your expert password.",

            data: {
                verified: result.verified,

                onboardingStatus:
                    result.onboardingStatus,

                expertUsername:
                    result.expertUsername,

                setupToken:
                    result.setupToken,

                expiresAt:
                    result.expiresAt,

                passwordSetupRequired: true
            }
        });

    } catch (error) {
        next(error);
    }
}


// ============================================
// SETUP EXPERT PASSWORD AND ACTIVATE ACCOUNT
// ============================================

export async function completeExpertPasswordSetup(
    req,
    res,
    next
) {
    try {
        const {
            setupToken,
            password,
            confirmPassword
        } = req.body;

        const result = await setupExpertPassword({
            setupToken,
            password,
            confirmPassword
        });

        return res.status(200).json({
            success: true,

            message:
                "Expert account activated successfully. You can now proceed to expert login.",

            data: {
                expertId: result.expertId,
                expertUsername:
                    result.expertUsername,
                displayName:
                    result.displayName,
                onboardingStatus:
                    result.onboardingStatus,
                isListed:
                    result.isListed
            }
        });

    } catch (error) {
        next(error);
    }
}
export async function confirmParticipation(
    req,
    res,
    next
) {
    try {

        const result =
            await confirmExpertParticipation(
                req.body.token
            );

        let delivery = null;

        try {

            delivery =
                await processScheduledExpertOnboarding(
                    result.workflowId
                );

        } catch {

            console.error(
                "[BOOKING] Immediate onboarding processing pending",
                {
                    workflowId: result.workflowId
                }
            );
        }

        return res.status(200).json({
            success: true,

            message: delivery?.emailSent
                ? "Participation confirmed. Check your email for your username and OTP."
                : "Participation confirmed. Check your email or request a new verification code if necessary.",

            data: {
                ...result,

                status: delivery
                    ? "invitation_issued"
                    : result.status,

                invitationId:
                    delivery?.invitationId ?? null,

                emailSent:
                    delivery?.emailSent ?? false,

                emailDeliveryStatus:
                    delivery?.emailDeliveryStatus ??
                    "unknown"
            }
        });

    } catch (error) {
        next(error);
    }
}