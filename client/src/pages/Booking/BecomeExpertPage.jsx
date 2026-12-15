
import {
    ArrowRight,
    BadgeCheck,
    ClipboardList,
    FileCheck,
    ShieldCheck,
    UserRound
} from "lucide-react";

import {
    useNavigate
} from "react-router-dom";

import "./ExpertApplication.css";


const APPLICATION_STEPS = [
    {
        icon: UserRound,
        title: "Create your application",
        description:
            "Provide your personal and professional information."
    },
    {
        icon: FileCheck,
        title: "Submit your credentials",
        description:
            "Add your qualifications and supporting documents."
    },
    {
        icon: ShieldCheck,
        title: "Application verification",
        description:
            "Our verification team reviews your application and credentials."
    },
    {
        icon: BadgeCheck,
        title: "Expert account onboarding",
        description:
            "Once approved and authorized, you will receive instructions to set up your expert account."
    }
];


export default function BecomeExpertPage() {

    const navigate = useNavigate();

    return (
        <section className="expert-application-page">

            <header className="expert-application-header">

                <div className="expert-heading-icon">
                    <BadgeCheck size={28} />
                </div>

                <h1>Become an Unwind Expert</h1>

                <p>
                    Join our network of mental wellness
                    professionals and help create a
                    supportive environment for people
                    seeking guidance.
                </p>

                <button
                    type="button"
                    className="expert-button expert-button-primary"
                    onClick={() =>
                        navigate(
                            "/dashboard/expert-application"
                        )
                    }
                >
                    Start or view application
                    <ArrowRight size={18} />
                </button>

            </header>

            <section className="expert-panel">

                <h2>
                    <ClipboardList size={20} />
                    Application process
                </h2>

                <div className="expert-process-grid">

                    {APPLICATION_STEPS.map(
                        (step, index) => {

                            const Icon = step.icon;

                            return (
                                <article
                                    className="expert-process-card"
                                    key={step.title}
                                >

                                    <Icon size={24} />

                                    <span>
                                        Step {index + 1}
                                    </span>

                                    <h3>{step.title}</h3>

                                    <p>
                                        {step.description}
                                    </p>

                                </article>
                            );
                        }
                    )}

                </div>

            </section>

            <section className="expert-panel">

                <h2>Before you apply</h2>

                <ul className="expert-requirements">

                    <li>
                        You must have an active Unwind account
                        with a verified email address.
                    </li>

                    <li>
                        Provide accurate professional information
                        and valid qualifications relevant to
                        your category.
                    </li>

                    <li>
                        Supporting documents must be submitted
                        in PDF, JPEG or PNG format.
                    </li>

                    <li>
                        Application approval does not immediately
                        activate your expert account.
                    </li>

                    <li>
                        Your professional profile must complete
                        a separate review before publication.
                    </li>

                </ul>

            </section>

            <section className="expert-panel">

                <h2>
                    <ShieldCheck size={20} />
                    Privacy and verification
                </h2>

                <p>
                    Your application documents are private
                    verification records. They are not displayed
                    on your public professional profile.
                </p>

                <p>
                    Only authorized personnel may access these
                    records for verification purposes.
                </p>

            </section>

        </section>
    );
}
