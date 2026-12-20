import { z } from "zod";

import AppError from "../../utils/AppError.js";

import {
    secureInputSchema
} from "../../utils/booking/secureInput.js";

import {
    lockProvisioningAdminSession,
    provisionExpertFromGrant,
    findProvisionedExpert,
    findExpertProvisioningAuthorization,
    initializeProvisionedExpertProfile,
    findProvisionedExpertProfile,
    initializeExpertProfileRevision,
    findInitialExpertProfileRevision,
    inheritExpertProfileQualifications,
    inheritExpertProfileCredentials,
    issueApprovedApplicationGrant,
    inheritExpertProfileDocuments
} from "../../models/booking/expertProvisioning.model.js";

import {
    lockUserIdentityById
} from "../../models/booking/expert.model.js";


// ============================================
// INTERNAL PROVISIONING INPUT VALIDATION
// ============================================

const provisioningContextSchema = secureInputSchema(
    z.strictObject({

        grantId: z.uuid(),

        adminUserId: z.uuid(),

        adminSessionId: z.uuid()

    })
);


// ============================================
// MAP EXPECTED DATABASE ERRORS
// ============================================

export const mapProvisioningError = (error) => {

    switch (error?.code) {

        case "42501":

            return new AppError(
                "Expert provisioning is not authorized",
                403
            );

        case "23505":

            return new AppError(
                "An expert account already exists",
                409
            );

        case "55000":
        case "23514":
        case "23503":

            return new AppError(
                "The access grant is invalid, unavailable or no longer eligible for provisioning",
                409
            );

        case "40001":
        case "40P01":
        case "55P03":

            return new AppError(
                "Provisioning is temporarily unavailable. Please try again.",
                503
            );

        default:

            return error;

    }

};
// ============================================
// INITIALIZE APPROVED PROFESSIONAL PROFILE
// ============================================

export const initializeApprovedExpertProfile = async (
    expertId,
    db
) => {

    const parsed = z.uuid().safeParse(expertId);

    if (!parsed.success) {

        throw new AppError(
            "Invalid expert identity",
            400
        );

    }

    const authorization =
        await assertExpertProvisioningAuthorization(
            parsed.data,
            db
        );


    // Profile initialization is restricted to
    // newly provisioned expert accounts.

    if (
        authorization.onboarding_status !== "invited"
    ) {

        throw new AppError(
            "Expert profile initialization is not available",
            409
        );

    }


    // Create the unpublished professional profile.
    // Existing profiles are not overwritten.

    await initializeProvisionedExpertProfile(
        parsed.data,
        db
    );


    // Retrieve and lock the profile before creating
    // revisions or inheriting supporting evidence.

    const profile =
        await findProvisionedExpertProfile(
            parsed.data,
            db
        );

    if (
        !profile ||
        profile.expert_id !== parsed.data ||
        profile.source_application_id !==
            authorization.application_id ||
        profile.publication_status !== "unpublished" ||
        profile.published_revision_id !== null
    ) {

        throw new AppError(
            "Professional profile initialization failed",
            500
        );

    }


    // Create the initial professional profile revision
    // from the approved application revision.

    await initializeExpertProfileRevision(
        {
            expertId: parsed.data,
            profileId: profile.profile_id
        },
        db
    );


    // Lock and validate the initial draft revision.

    const revision =
        await findInitialExpertProfileRevision(
            profile.profile_id,
            db
        );

    if (
        !revision ||
        revision.profile_id !== profile.profile_id ||
        revision.revision_number !== 1 ||
        revision.source_application_revision_id !==
            authorization.revision_id ||
        revision.submitted_at !== null
    ) {

        throw new AppError(
            "Invalid initial professional profile revision",
            500
        );

    }


    // Inherit educational and professional qualifications.

    const qualifications =
        await inheritExpertProfileQualifications(
            revision.revision_id,
            db
        );


    // Inherit professional registrations and licenses.

    const credentials =
        await inheritExpertProfileCredentials(
            revision.revision_id,
            db
        );


    // Inherit clean, authenticated supporting documents.
    // Only existing private asset references are copied.

    const documents =
        await inheritExpertProfileDocuments(
            revision.revision_id,
            db
        );


    // Revalidate authorization before returning
    // the initialized professional profile.

    await assertExpertProvisioningAuthorization(
        parsed.data,
        db
    );


    // Return minimal initialization metadata.
    // Do not return private document storage information.

    return {

        profileId: profile.profile_id,

        revisionId: revision.revision_id,

        sourceApplicationId:
            authorization.application_id,

        sourceApplicationRevisionId:
            authorization.revision_id,

        publicationStatus:
            profile.publication_status,

        revisionNumber:
            revision.revision_number,

        inheritedQualifications:
            qualifications.length,

        inheritedCredentials:
            credentials.length,

        inheritedDocuments:
            documents.length

    };

};

// ============================================
// TRANSACTIONAL EXPERT PROVISIONING
// ============================================
export const provisionMajorityApprovedExpert = async (
    {
        applicationId,
        adminUserId,
        adminSessionId
    },
    db
) => {
    const parsed = secureInputSchema(
        z.strictObject({
            applicationId: z.uuid(),
            adminUserId: z.uuid(),
            adminSessionId: z.uuid()
        })
    ).safeParse({
        applicationId,
        adminUserId,
        adminSessionId
    });

    if (!parsed.success) {
        throw new AppError(
            "Invalid automatic provisioning request",
            400
        );
    }

    const adminSession =
        await lockProvisioningAdminSession({
            adminUserId,
            adminSessionId
        }, db);

    if (!adminSession) {
        throw new AppError(
            "A valid administrator session is required",
            403
        );
    }

    try {
        const grantId =
            await issueApprovedApplicationGrant(
                applicationId,
                db
            );

        if (!grantId) {
            throw new AppError(
                "Expert access authorization failed",
                409
            );
        }

        return await provisionApprovedExpert({
            grantId,
            adminUserId,
            adminSessionId
        }, db);

    } catch (error) {
        throw mapProvisioningError(error);
    }
};
export const provisionApprovedExpert = async (
    input,
    db
) => {

    const parsed =
        provisioningContextSchema.safeParse(input);

    if (!parsed.success) {

        throw new AppError(
            "Invalid expert provisioning request",
            400
        );

    }

    const {
        grantId,
        adminUserId,
        adminSessionId
    } = parsed.data;


    // Revalidate administrator identity inside
    // the provisioning transaction.

    const adminSession =
        await lockProvisioningAdminSession(
            {
                adminUserId,
                adminSessionId
            },
            db
        );

    if (!adminSession) {

        throw new AppError(
            "A valid administrator session is required",
            403
        );

    }


    // PostgreSQL performs grant validation,
    // expert creation and grant consumption.

    let expertId;

    try {

        expertId = await provisionExpertFromGrant(
            grantId,
            db
        );

    } catch (error) {

        throw mapProvisioningError(error);

    }


    if (!expertId) {

        throw new AppError(
            "Expert provisioning could not be completed",
            500
        );

    }


    // Retrieve the identity created from the
    // approved application.

    const expert = await findProvisionedExpert(
        expertId,
        db
    );

    if (!expert) {

        throw new AppError(
            "Invalid provisioned expert state",
            500
        );

    }


    // Retrieve the current verified email identity.

    const user = await lockUserIdentityById(
        expert.user_id,
        db
    );

    if (
        !user ||
        user.account_status !== "active" ||
        user.email_verified !== true
    ) {

        throw new AppError(
            "The applicant is no longer eligible",
            409
        );

    }

    // Verify the completed provisioning authorization
    // before initializing the professional profile.

    const authorization =
        await assertExpertProvisioningAuthorization(
            expert.expert_id,
            db
        );

    if (authorization.grant_id !== grantId) {

        throw new AppError(
            "Expert provisioning authorization mismatch",
            500
        );

    }


    // Initialize the professional profile within
    // the same provisioning transaction.
    //
    // Any initialization failure must propagate
    // to the transaction owner and trigger rollback.

    const profile =
        await initializeApprovedExpertProfile(
            expert.expert_id,
            db
        );


    // Return the provisioned expert, verified user
    // and initialized professional profile metadata.

    return {
        expert,
        user,
        grantId,
        profile
    };

};

// ============================================
// REQUIRE VALID EXPERT PROVISIONING AUTHORIZATION
// ============================================

export const assertExpertProvisioningAuthorization = async (
    expertId,
    db
) => {

    // Validate expert identity.

    const parsed = z.uuid().safeParse(expertId);

    if (!parsed.success) {

        throw new AppError(
            "Invalid expert identity",
            400
        );

    }


    // Verify the original provisioning authorization.

    const authorization =
        await findExpertProvisioningAuthorization(
            parsed.data,
            db
        );


    // Fail closed if the authorization is missing
    // or the approved email identity has changed.

    if (!authorization) {

        throw new AppError(
            "Expert onboarding authorization is no longer valid. Administrative review is required.",
            403
        );

    }


    return authorization;

};