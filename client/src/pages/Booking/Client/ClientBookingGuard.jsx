import {
    Navigate,
    Outlet,
    useLocation
} from "react-router-dom";

import {
    useAuth
} from "../../../context/AuthContext";

import {
    BookingShell,
    BookingState
} from "../Public/PublicBookingShared";


export default function ClientBookingGuard() {

    const {
        isAuthenticated,
        initializing
    } = useAuth();

    const location = useLocation();

    if (initializing) {

        return (

            <BookingShell>

                <BookingState loading />

            </BookingShell>

        );

    }

    if (!isAuthenticated) {

        return (

            <Navigate
                to="/login"
                replace
                state={{
                    from: location.pathname,
                    message:
                        "Sign in to continue with your workshop booking."
                }}
            />

        );

    }

    return <Outlet />;

}