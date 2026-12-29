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
    getClientBookings,
    getClientBooking,
    createBookingRequest,
    withdrawBooking,
    confirmBooking,
      getBookingPayment,
    submitBookingPayment,
    cancelBooking
} from "../../services/booking/clientBooking.service";

function useClientBookingResource(loader) {

    const resource = useBookingResource(loader);

    const retryRef = useRef(resource.retry);

    const lastRefresh = useRef(0);


    useEffect(() => {

        retryRef.current = resource.retry;

    }, [resource.retry]);


   useEffect(() => {

    lastRefresh.current = Date.now();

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
export function useClientBookings(filters) {

    const {
        page,
        limit,
        status,
        search,
        sort
    } = filters;

    const loader = useCallback(
        signal => getClientBookings(
            { page, limit, status, search, sort },
            signal
        ),
        [page, limit, status, search, sort]
    );

    return useClientBookingResource(loader);

}


export function useClientBooking(reference) {

    const loader = useCallback(
        signal => getClientBooking(reference, signal),
        [reference]
    );

    return useClientBookingResource(loader);

}


export function useBookingMutation() {

    const locked = useRef(false);

    const [pending, setPending] = useState(false);

    const [error, setError] = useState("");

    async function execute(operation) {

        if (locked.current) return null;

        locked.current = true;

        setPending(true);
        setError("");

        try {

            return await operation();

        } catch (requestError) {

            setError(
                requestError.response?.data?.message ||
                "Unable to complete the request. Please try again."
            );

            return null;

        } finally {

            locked.current = false;
            setPending(false);

        }

    }

    return {

        pending,
        error,

        clearError: () => setError(""),

        submit: payload =>
            execute(() => createBookingRequest(payload)),

       withdraw: reference =>
    execute(() => withdrawBooking(reference)),

confirm: (reference, payload) =>
    execute(() => confirmBooking(reference, payload)),

submitPayment: (reference, payload) =>
    execute(() => submitBookingPayment(
        reference,
        payload
    )),

    cancel: (reference, payload) =>
    execute(() => cancelBooking(reference, payload))

    };

}

export function useBookingPayment(reference) {

    const loader = useCallback(

        signal => getBookingPayment(
            reference,
            signal
        ),

        [reference]

    );

    return useClientBookingResource(loader);

}