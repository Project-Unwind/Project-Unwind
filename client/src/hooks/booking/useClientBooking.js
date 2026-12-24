import {
    useCallback,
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
    withdrawBooking
} from "../../services/booking/clientBooking.service";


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

    return useBookingResource(loader);

}


export function useClientBooking(reference) {

    const loader = useCallback(
        signal => getClientBooking(reference, signal),
        [reference]
    );

    return useBookingResource(loader);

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
            execute(() => withdrawBooking(reference))

    };

}