
import {
    useCallback,
    useEffect,
    useRef,
    useState
} from "react";

import * as applicationService
    from "../../services/booking/expertApplicationService";


// ============================================
// CONFIGURATION
// ============================================

const EDITABLE_STATUSES = new Set([
    "draft",
    "information_requested"
]);

const WITHDRAWABLE_STATUSES = new Set([
    "draft",
    "submitted",
    "under_review",
    "information_requested"
]);


// ============================================
// APPLICATION HOOK
// ============================================

export default function useExpertApplication() {

    const [details, setDetails] = useState(null);

    const [history, setHistory] = useState([]);

    const [readiness, setReadiness] = useState(null);

    const [correctionRequests, setCorrectionRequests] =
        useState([]);

    const [loading, setLoading] = useState(true);

    const [historyLoading, setHistoryLoading] =
        useState(false);

    const [readinessLoading, setReadinessLoading] =
        useState(false);

    const [pendingAction, setPendingAction] =
        useState(null);

    const [uploadProgress, setUploadProgress] =
        useState(null);

    const [error, setError] = useState(null);

    const [success, setSuccess] = useState(null);


    // ========================================
    // REQUEST LIFECYCLE
    // ========================================

    const mountedRef = useRef(false);

    const mutationRef = useRef(false);

    const readControllerRef = useRef(null);

    const readinessControllerRef = useRef(null);

    const historyControllerRef = useRef(null);

    const documentControllerRef = useRef(null);


    // ========================================
    // DERIVED APPLICATION STATE
    // ========================================

    const application =
        details?.application ?? null;

    const revision =
        details?.revision ?? null;

    const qualifications =
        details?.qualifications ?? [];

    const documents =
        details?.documents ?? [];

    const applicationId =
        application?.application_id ?? null;

    const revisionId =
        revision?.revision_id ?? null;

    const status =
        application?.status ?? null;

    const hasApplication =
        Boolean(applicationId);

    const isEditable =
        Boolean(
            applicationId &&
            revisionId &&
            EDITABLE_STATUSES.has(status) &&
            !revision?.submitted_at
        );

    const isCorrection =
        status === "information_requested";

    const canStartCorrection =
        Boolean(
            applicationId &&
            isCorrection
        );

    const canWithdraw =
        Boolean(
            applicationId &&
            WITHDRAWABLE_STATUSES.has(status)
        );

    const declarationAccepted =
        revision?.declaration_accepted === true;

    const isBusy =
        pendingAction !== null;

    const canSubmit =
        Boolean(
            isEditable &&
            declarationAccepted &&
            readiness?.ready === true &&
            !isBusy &&
            !loading &&
            !readinessLoading
        );


    // ========================================
    // MESSAGE MANAGEMENT
    // ========================================

    const clearMessages = useCallback(() => {
        setError(null);
        setSuccess(null);
    }, []);


    const reportError = useCallback(
        async (requestError, fallback) => {

            if (
                requestError?.code === "ERR_CANCELED" ||
                requestError?.name === "AbortError"
            ) {
                return;
            }

            const message =
                await applicationService
                    .getExpertApplicationError(
                        requestError,
                        fallback
                    );

            if (mountedRef.current) {
                setError(message);
            }
        },
        []
    );


    // ========================================
    // INVALIDATE READINESS
    // ========================================

    const invalidateReadiness = useCallback(() => {

        readinessControllerRef.current?.abort();

        readinessControllerRef.current = null;

        setReadiness(null);

        setReadinessLoading(false);

    }, []);


    // ========================================
    // LOAD APPLICATION
    // ========================================

    const loadApplication = useCallback(
        async (
            targetApplicationId = null,
            { silent = false } = {}
        ) => {

            readControllerRef.current?.abort();

            const controller =
                new AbortController();

            readControllerRef.current =
                controller;

            invalidateReadiness();

            if (!silent) {
                setLoading(true);
            }

            try {

                const result =
                    targetApplicationId
                        ? await applicationService
                            .getExpertApplication(
                                targetApplicationId,
                                controller.signal
                            )
                        : await applicationService
                            .getCurrentExpertApplication(
                                controller.signal
                            );

                if (
                    !mountedRef.current ||
                    controller.signal.aborted
                ) {
                    return null;
                }

                setDetails(result);

                if (
                    result?.application?.status !==
                    "information_requested"
                ) {
                    setCorrectionRequests([]);
                }

                return result;

            } finally {

                if (
                    mountedRef.current &&
                    readControllerRef.current ===
                        controller
                ) {
                    setLoading(false);
                }
            }
        },
        [invalidateReadiness]
    );


    // ========================================
    // INITIAL LOAD AND CLEANUP
    // ========================================

    useEffect(() => {

        mountedRef.current = true;

        loadApplication().catch((requestError) => {

            reportError(
                requestError,
                "Unable to load your expert application."
            );
        });

        return () => {

            mountedRef.current = false;

            readControllerRef.current?.abort();

            readinessControllerRef.current?.abort();

            historyControllerRef.current?.abort();

            documentControllerRef.current?.abort();
        };

    }, [loadApplication, reportError]);


    // ========================================
    // REFRESH APPLICATION
    // ========================================

    const refreshApplication = useCallback(
        async () => {

            if (mutationRef.current) {
                return null;
            }

            clearMessages();

            try {

                return await loadApplication(
                    applicationId
                );

            } catch (requestError) {

                await reportError(
                    requestError,
                    "Unable to refresh your application."
                );

                return null;
            }
        },
        [
            applicationId,
            clearMessages,
            loadApplication,
            reportError
        ]
    );


    // ========================================
    // APPLICATION HISTORY
    // ========================================

    const loadHistory = useCallback(async () => {

        historyControllerRef.current?.abort();

        const controller =
            new AbortController();

        historyControllerRef.current =
            controller;

        setHistoryLoading(true);

        try {

            const result =
                await applicationService
                    .getExpertApplicationHistory(
                        controller.signal
                    );

            if (
                mountedRef.current &&
                !controller.signal.aborted
            ) {

                setHistory(
                    Array.isArray(result)
                        ? result
                        : []
                );
            }

            return result;

        } catch (requestError) {

            await reportError(
                requestError,
                "Unable to load application history."
            );

            return null;

        } finally {

            if (
                mountedRef.current &&
                historyControllerRef.current ===
                    controller
            ) {
                setHistoryLoading(false);
            }
        }

    }, [reportError]);


    // ========================================
    // CENTRALIZED MUTATION HANDLER
    // ========================================

    const runMutation = useCallback(
        async (
            action,
            operation,
            {
                successMessage = null,
                refresh = true,
                refreshId = null,
                onResult = null
            } = {}
        ) => {

            if (mutationRef.current) {
                return null;
            }

            mutationRef.current = true;

            readControllerRef.current?.abort();

            invalidateReadiness();

            setPendingAction(action);

            clearMessages();

            try {

                const result =
                    await operation();

                if (!mountedRef.current) {
                    return result;
                }

                if (typeof onResult === "function") {
                    onResult(result);
                }

                if (refresh) {

                    const targetId =
                        refreshId ??
                        result?.application
                            ?.application_id ??
                        applicationId;

                    try {

                        await loadApplication(
                            targetId,
                            { silent: true }
                        );

                    } catch (refreshError) {

                        // The mutation already succeeded.
                        // Do not report it as a failed save.

                        setDetails(null);

                        await reportError(
                            refreshError,
                            "Changes were saved, but the application could not be refreshed."
                        );
                    }
                }

                if (
                    mountedRef.current &&
                    successMessage
                ) {
                    setSuccess(successMessage);
                }

                return result;

            } catch (requestError) {

                await reportError(requestError);

                return null;

            } finally {

                mutationRef.current = false;

                if (mountedRef.current) {

                    setPendingAction(null);

                    setUploadProgress(null);

                    setLoading(false);
                }
            }
        },
        [
            applicationId,
            clearMessages,
            invalidateReadiness,
            loadApplication,
            reportError
        ]
    );


    // ========================================
    // EDITABLE APPLICATION GUARD
    // ========================================

    const requireEditableApplication =
        useCallback(() => {

            if (
                !isEditable ||
                !applicationId ||
                !revisionId
            ) {

                setError(
                    "This application is not currently editable."
                );

                return false;
            }

            return true;

        }, [
            applicationId,
            revisionId,
            isEditable
        ]);


    // ========================================
    // START APPLICATION
    // ========================================

    const startApplication = useCallback(
        async () => {

            return runMutation(
                "start_application",

                () => applicationService
                    .startExpertApplication(),

                {
                    successMessage:
                        "Your application is ready."
                }
            );
        },
        [runMutation]
    );


    // ========================================
    // SAVE PERSONAL INFORMATION
    // ========================================

    const savePersonalInformation = useCallback(
        async (input) => {

            if (!requireEditableApplication()) {
                return null;
            }

            return runMutation(
                "save_personal",

                () => applicationService
                    .saveApplicationPersonalInformation(
                        applicationId,
                        revisionId,
                        input
                    ),

                {
                    successMessage:
                        "Personal information saved."
                }
            );
        },
        [
            applicationId,
            revisionId,
            requireEditableApplication,
            runMutation
        ]
    );


    // ========================================
    // SAVE PROFESSIONAL INFORMATION
    // ========================================

    const saveProfessionalInformation = useCallback(
        async (input) => {

            if (!requireEditableApplication()) {
                return null;
            }

            return runMutation(
                "save_professional",

                () => applicationService
                    .saveApplicationProfessionalInformation(
                        applicationId,
                        revisionId,
                        input
                    ),

                {
                    successMessage:
                        "Professional information saved."
                }
            );
        },
        [
            applicationId,
            revisionId,
            requireEditableApplication,
            runMutation
        ]
    );


    // ========================================
    // ADD QUALIFICATION
    // ========================================

    const addQualification = useCallback(
        async (input) => {

            if (!requireEditableApplication()) {
                return null;
            }

            return runMutation(
                "add_qualification",

                () => applicationService
                    .addExpertApplicationQualification(
                        applicationId,
                        revisionId,
                        input
                    ),

                {
                    successMessage:
                        "Qualification added."
                }
            );
        },
        [
            applicationId,
            revisionId,
            requireEditableApplication,
            runMutation
        ]
    );


    // ========================================
    // EDIT QUALIFICATION
    // ========================================

    const editQualification = useCallback(
        async (qualificationId, input) => {

            if (!requireEditableApplication()) {
                return null;
            }

            return runMutation(
                "edit_qualification",

                () => applicationService
                    .editExpertApplicationQualification(
                        applicationId,
                        revisionId,
                        qualificationId,
                        input
                    ),

                {
                    successMessage:
                        "Qualification updated."
                }
            );
        },
        [
            applicationId,
            revisionId,
            requireEditableApplication,
            runMutation
        ]
    );


    // ========================================
    // REMOVE QUALIFICATION
    // ========================================

    const removeQualification = useCallback(
        async (qualificationId) => {

            if (!requireEditableApplication()) {
                return null;
            }

            return runMutation(
                "remove_qualification",

                () => applicationService
                    .removeExpertApplicationQualification(
                        applicationId,
                        revisionId,
                        qualificationId
                    ),

                {
                    successMessage:
                        "Qualification removed."
                }
            );
        },
        [
            applicationId,
            revisionId,
            requireEditableApplication,
            runMutation
        ]
    );


    // ========================================
    // DOCUMENT UPLOAD
    // ========================================

    const uploadDocument = useCallback(
        async (file, metadata) => {

            if (!requireEditableApplication()) {
                return null;
            }

            return runMutation(
                "upload_document",

                async () => {

                    const controller =
                        new AbortController();

                    documentControllerRef.current =
                        controller;

                    setUploadProgress(0);

                    try {

                        return await applicationService
                            .uploadExpertApplicationDocument(
                                applicationId,
                                revisionId,
                                file,
                                metadata,

                                (progress) => {

                                    if (
                                        mountedRef.current &&
                                        !controller.signal.aborted
                                    ) {
                                        setUploadProgress(
                                            progress
                                        );
                                    }
                                },

                                controller.signal
                            );

                    } finally {

                        if (
                            documentControllerRef.current ===
                            controller
                        ) {
                            documentControllerRef.current =
                                null;
                        }
                    }
                },

                {
                    successMessage:
                        "Document uploaded. Security scanning is pending."
                }
            );
        },
        [
            applicationId,
            revisionId,
            requireEditableApplication,
            runMutation
        ]
    );


    // ========================================
    // SECURE DOCUMENT DOWNLOAD
    // ========================================

    const downloadDocument = useCallback(
        async (documentId, originalFilename) => {

            return runMutation(
                "download_document",

                async () => {

                    const controller =
                        new AbortController();

                    documentControllerRef.current =
                        controller;

                    try {

                        await applicationService
                            .downloadExpertApplicationDocument(
                                documentId,
                                originalFilename,
                                controller.signal
                            );

                        return true;

                    } finally {

                        if (
                            documentControllerRef.current ===
                            controller
                        ) {
                            documentControllerRef.current =
                                null;
                        }
                    }
                },

                {
                    refresh: false
                }
            );
        },
        [runMutation]
    );


    // ========================================
    // REMOVE DOCUMENT
    // ========================================

    const removeDocument = useCallback(
        async (documentId) => {

            if (!requireEditableApplication()) {
                return null;
            }

            return runMutation(
                "remove_document",

                () => applicationService
                    .removeExpertApplicationDocument(
                        documentId
                    ),

                {
                    successMessage:
                        "Document removed."
                }
            );
        },
        [
            requireEditableApplication,
            runMutation
        ]
    );


    // ========================================
    // CHECK APPLICATION READINESS
    // ========================================

    const checkReadiness = useCallback(
        async () => {

            if (
                mutationRef.current ||
                !requireEditableApplication()
            ) {
                return null;
            }

            readinessControllerRef.current?.abort();

            const controller =
                new AbortController();

            readinessControllerRef.current =
                controller;

            setReadinessLoading(true);

            setReadiness(null);

            clearMessages();

            try {

                const result =
                    await applicationService
                        .getExpertApplicationReadiness(
                            applicationId,
                            revisionId,
                            controller.signal
                        );

                if (
                    mountedRef.current &&
                    !controller.signal.aborted
                ) {
                    setReadiness(result);
                }

                return result;

            } catch (requestError) {

                await reportError(
                    requestError,
                    "Unable to evaluate application readiness."
                );

                return null;

            } finally {

                if (
                    mountedRef.current &&
                    readinessControllerRef.current ===
                        controller
                ) {
                    setReadinessLoading(false);
                }
            }
        },
        [
            applicationId,
            revisionId,
            requireEditableApplication,
            clearMessages,
            reportError
        ]
    );


    // ========================================
    // ACCEPT DECLARATION
    // ========================================

    const acceptDeclaration = useCallback(
        async (
            declarationVersion,
            confirmed
        ) => {

            if (
                confirmed !== true ||
                !requireEditableApplication()
            ) {
                return null;
            }

            return runMutation(
                "accept_declaration",

                () => applicationService
                    .saveExpertApplicationDeclaration(
                        applicationId,
                        revisionId,
                        declarationVersion
                    ),

                {
                    successMessage:
                        "Declaration accepted."
                }
            );
        },
        [
            applicationId,
            revisionId,
            requireEditableApplication,
            runMutation
        ]
    );


    // ========================================
    // SUBMIT APPLICATION
    // ========================================

    const submitApplication = useCallback(
        async (confirmed) => {

            if (confirmed !== true) {
                return null;
            }

            if (
                !canSubmit ||
                status !== "draft"
            ) {

                setError(
                    "Complete all application requirements before submitting."
                );

                return null;
            }

            return runMutation(
                "submit_application",

                () => applicationService
                    .submitExpertApplication(
                        applicationId,
                        revisionId
                    ),

                {
                    successMessage:
                        "Application submitted for verification."
                }
            );
        },
        [
            applicationId,
            revisionId,
            canSubmit,
            status,
            runMutation
        ]
    );


    // ========================================
    // START OR RESUME CORRECTION
    // ========================================

    const startCorrection = useCallback(
        async () => {

            if (!canStartCorrection) {

                setError(
                    "Corrections are not currently permitted."
                );

                return null;
            }

            return runMutation(
                "start_correction",

                () => applicationService
                    .startExpertApplicationCorrection(
                        applicationId
                    ),

                {
                    successMessage:
                        "Correction revision is ready.",

                    onResult(result) {

                        setCorrectionRequests(
                            Array.isArray(result?.requests)
                                ? result.requests
                                : []
                        );
                    }
                }
            );
        },
        [
            applicationId,
            canStartCorrection,
            runMutation
        ]
    );


    // ========================================
    // RESUBMIT CORRECTED APPLICATION
    // ========================================

    const resubmitApplication = useCallback(
        async (
            correctionResponse,
            confirmed
        ) => {

            if (confirmed !== true) {
                return null;
            }

            if (
                !canSubmit ||
                !isCorrection
            ) {

                setError(
                    "Complete all correction requirements before resubmitting."
                );

                return null;
            }

            const response =
                String(correctionResponse ?? "")
                    .trim();

            if (
                response.length < 10 ||
                response.length > 3000
            ) {

                setError(
                    "Your correction response must contain between 10 and 3000 characters."
                );

                return null;
            }

            return runMutation(
                "resubmit_application",

                () => applicationService
                    .resubmitExpertApplication(
                        applicationId,
                        revisionId,
                        response
                    ),

                {
                    successMessage:
                        "Corrected application submitted.",

                    onResult() {
                        setCorrectionRequests([]);
                    }
                }
            );
        },
        [
            applicationId,
            revisionId,
            canSubmit,
            isCorrection,
            runMutation
        ]
    );


    // ========================================
    // WITHDRAW APPLICATION
    // ========================================

    const withdrawApplication = useCallback(
        async (
            reason,
            confirmed
        ) => {

            if (
                confirmed !== true ||
                !canWithdraw
            ) {
                return null;
            }

            return runMutation(
                "withdraw_application",

                () => applicationService
                    .withdrawExpertApplication(
                        applicationId,
                        reason
                    ),

                {
                    successMessage:
                        "Application withdrawn.",

                    onResult() {
                        setCorrectionRequests([]);
                    }
                }
            );
        },
        [
            applicationId,
            canWithdraw,
            runMutation
        ]
    );


    // ========================================
    // PUBLIC HOOK INTERFACE
    // ========================================

    return {

        // Application data

        application,
        revision,
        qualifications,
        documents,
        history,
        readiness,
        correctionRequests,

        // Identifiers

        applicationId,
        revisionId,
        status,

        // Derived state

        hasApplication,
        isEditable,
        isCorrection,
        canStartCorrection,
        canWithdraw,
        canSubmit,
        declarationAccepted,

        // Request state

        loading,
        historyLoading,
        readinessLoading,
        isBusy,
        pendingAction,
        uploadProgress,

        // Messages

        error,
        success,
        clearMessages,

        // Application operations

        startApplication,
        refreshApplication,
        loadHistory,

        // Information operations

        savePersonalInformation,
        saveProfessionalInformation,

        // Qualification operations

        addQualification,
        editQualification,
        removeQualification,

        // Document operations

        uploadDocument,
        downloadDocument,
        removeDocument,

        // Submission operations

        checkReadiness,
        acceptDeclaration,
        submitApplication,

        // Correction operations

        startCorrection,
        resubmitApplication,

        // Withdrawal

        withdrawApplication
    };
}
