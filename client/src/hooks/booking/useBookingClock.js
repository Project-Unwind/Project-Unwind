import { useEffect, useState } from "react";

export default function useBookingClock(intervalMs = 1000) {

    const [now, setNow] = useState(() => Date.now());

    useEffect(() => {

        const timer = setInterval(() => {
            setNow(Date.now());
        }, intervalMs);

        return () => clearInterval(timer);

    }, [intervalMs]);

    return now;

}