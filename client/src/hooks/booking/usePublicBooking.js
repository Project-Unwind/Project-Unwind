import {
    useEffect,
    useState
} from "react";


export function useBookingResource(loader) {

    const [attempt, setAttempt] = useState(0);

    const [result, setResult] = useState(null);


    useEffect(() => {

        const controller = new AbortController();

        let active = true;


        Promise.resolve()

            .then(() => loader(controller.signal))

            .then(data => {

                if (active) {

                    setResult({

                        loader,
                        attempt,
                        data,
                        error: null,
                        status: null

                    });

                }

            })

            .catch(error => {

                if (!active || controller.signal.aborted) {

                    return;

                }

                setResult({

                    loader,
                    attempt,
                    data: null,
                    error: "Unable to load this information.",
                    status: error.response?.status ?? null

                });

            });


        return () => {

            active = false;

            controller.abort();

        };

    }, [loader, attempt]);


    const current =

        result?.loader === loader &&

        result?.attempt === attempt

            ? result

            : null;


    return {

        data: current?.data ?? null,

        loading: current === null,

        error: current?.error ?? null,

        status: current?.status ?? null,

        retry: () => setAttempt(value => value + 1)

    };

}


export function useBookingTitle(title, description) {

    useEffect(() => {

        const previousTitle = document.title;

        document.title = `${title} | Unwind`;


        let meta = document.querySelector(
            'meta[name="description"]'
        );

        const created = !meta;


        if (!meta) {

            meta = document.createElement("meta");

            meta.name = "description";

            document.head.appendChild(meta);

        }


        const previousDescription =
            meta.getAttribute("content");


        meta.content = description ||
            "Discover educational wellness workshops and professional experts on Unwind.";


        return () => {

            document.title = previousTitle;

            if (created) {

                meta.remove();

            } else if (previousDescription === null) {

                meta.removeAttribute("content");

            } else {

                meta.content = previousDescription;

            }

        };

    }, [title, description]);

}