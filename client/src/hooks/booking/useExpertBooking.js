import {
    useCallback,
    useEffect,
    useRef,
    useState
} from "react";

import {
    useBookingResource
} from "./usePublicBooking";

import {
    getExpertDashboard,
    getExpertBookings,
    getExpertBooking,
    startBookingReview,
    acceptExpertBooking,
    rejectExpertBooking,
    getExpertAvailability,
    createAvailabilityBlock,
    getExpertCalendar,
    removeAvailabilityBlock,
    markExpertArrival,
    acknowledgeExpertBalance,
    startExpertWorkshop,
    completeExpertWorkshop,
    cancelExpertBooking
} from "../../services/booking/expertBooking.service";


// ============================================
// RESOURCE WITH WINDOW FOCUS REFRESH
// ============================================

function useExpertResource(loader) {

    const resource = useBookingResource(loader);

    const retryRef = useRef(resource.retry);

    const lastRefresh = useRef(0);

    useEffect(() => {

        retryRef.current = resource.retry;

    }, [resource.retry]);


    useEffect(() => {

        function refreshOnFocus() {

            if (
                document.visibilityState !== "visible"
            ) {

                return;

            }

            const now = Date.now();

            if (now - lastRefresh.current < 15000) {

                return;

            }

            lastRefresh.current = now;

            retryRef.current();

        }

        window.addEventListener(
            "focus",
            refreshOnFocus
        );

        document.addEventListener(
            "visibilitychange",
            refreshOnFocus
        );

        return () => {

            window.removeEventListener(
                "focus",
                refreshOnFocus
            );

            document.removeEventListener(
                "visibilitychange",
                refreshOnFocus
            );

        };

    }, []);


    return resource;

}


// ============================================
// DASHBOARD
// ============================================

export function useExpertDashboard() {

    const loader = useCallback(
        signal => getExpertDashboard(signal),
        []
    );

    return useExpertResource(loader);

}


// ============================================
// BOOKING LIST
// ============================================

export function useExpertBookings(filters = {}) {

    const {

        page = 1,

        limit = 10,

        status = "",

        search = "",

        sort = "newest"

    } = filters;


    const loader = useCallback(

        signal => getExpertBookings(

            {
                page,
                limit,
                status,
                search,
                sort
            },

            signal

        ),

        [page, limit, status, search, sort]

    );

    return useExpertResource(loader);

}


// ============================================
// BOOKING DETAILS
// ============================================

export function useExpertBooking(reference) {

    const loader = useCallback(

        signal => getExpertBooking(
            reference,
            signal
        ),

        [reference]

    );

    return useExpertResource(loader);

}


// ============================================
// AVAILABILITY
// ============================================

export function useExpertAvailability() {

    const loader = useCallback(

        signal => getExpertAvailability(signal),

        []

    );

    return useExpertResource(loader);

}

function useExpertMutation() {

    const [pending, setPending] = useState(false);
    const [error, setError] = useState("");
    const [status, setStatus] = useState(null);

    const locked = useRef(false);
    const mounted = useRef(false);

    useEffect(() => {

        mounted.current = true;

        return () => {
            mounted.current = false;
        };

    }, []);

    const clearError = useCallback(() => {

        setError("");
        setStatus(null);

    }, []);

    const execute = useCallback(async (operation) => {

        if (locked.current || !mounted.current) {
            return null;
        }

        locked.current = true;

        setPending(true);
        setError("");
        setStatus(null);

        try {

            return await operation();

        } catch (requestError) {

            if (mounted.current) {

                setError(
                    requestError?.response?.data?.message ||
                    "Unable to complete the request. Please try again."
                );

                setStatus(
                    requestError?.response?.status ?? null
                );

            }

            return null;

        } finally {

            locked.current = false;

            if (mounted.current) {
                setPending(false);
            }

        }

    }, []);

    return {
        pending,
        error,
        status,
        clearError,
        execute
    };

}
// ============================================
// SHARED MUTATION PROTECTION
// ============================================

export function useExpertBookingMutation() {

    const mutation = useExpertMutation();

    return {

        ...mutation,

        review: reference =>

            mutation.execute(
                () => startBookingReview(reference)
            ),

        accept: reference =>

            mutation.execute(
                () => acceptExpertBooking(reference)
            ),

        reject: (reference, rejection) =>

            mutation.execute(
                () => rejectExpertBooking(
                    reference,
                    rejection
                )
            ),

        arrive: reference =>

            mutation.execute(
                () => markExpertArrival(reference)
            ),

        acknowledgeBalance: (reference, payload) =>

            mutation.execute(
                () => acknowledgeExpertBalance(
                    reference,
                    payload
                )
            ),

        startWorkshop: reference =>

            mutation.execute(
                () => startExpertWorkshop(reference)
            ),

        completeWorkshop: reference =>

            mutation.execute(
                () => completeExpertWorkshop(reference)
            ),

        cancel: (reference, payload) =>

            mutation.execute(
                () => cancelExpertBooking(
                    reference,
                    payload
                )
            )

    };

}


// ============================================
// BOOKING MUTATIONS
// ============================================




// ============================================
// AVAILABILITY MUTATIONS
// ============================================

export function useExpertAvailabilityMutation() {

    const mutation = useExpertMutation();

    return {

        ...mutation,

        createBlock: input =>

            mutation.execute(
                () => createAvailabilityBlock(input)
            ),

        removeBlock: id =>

            mutation.execute(
                () => removeAvailabilityBlock(id)
            )

    };

}

export function useExpertCalendar(month) {

    const loader = useCallback(

        signal => getExpertCalendar(
            month,
            signal
        ),

        [month]

    );

    return useExpertResource(loader);

}