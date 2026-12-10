"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import {
    Dialog,
    DialogBackdrop,
    DialogClose,
    DialogContent,
    DialogDescription,
    DialogTitle,
    DialogTrigger,
} from "@ui-sdk/react/dialog";
import { ApiError, requestMagicLink, session } from "@/lib/api";
import PiggyCanvas from "./piggy-canvas";

const FEATURES = [
    {
        index: "01",
        title: "Canonical Listing",
        body: "Draft each garment once with measurements, condition, and photos in one " +
            "marketplace-neutral record.",
    },
    {
        index: "02",
        title: "Marketplace Override",
        body: "Adjust price, taxonomy, and presentation per marketplace without duplicating " +
            "physical facts.",
    },
    {
        index: "03",
        title: "Publish Run",
        body: "Publish through your own Paired Browser and Marketplace Sessions. You review " +
            "every listing before it goes live.",
    },
];

const DEMO_STEPS = [
    {
        step: "01",
        label: "Canonical Listing",
        detail: "Vintage 90s Selvedge Denim Jacket · Size M · Good condition · $84",
    },
    {
        step: "02",
        label: "Marketplace Override",
        detail: "Depop $88 (#vintageworkwear) · Grailed $92 (Outerwear / Denim) · Poshmark $85",
    },
    {
        step: "03",
        label: "Publish Run",
        detail: "Paired Browser opens each Marketplace Session with fields prefilled for your " +
            "final review.",
    },
];

export default function SignIn({ initialError }: { initialError: string }) {
    const router = useRouter();
    const [error, setError] = useState(initialError);
    const [pending, setPending] = useState(false);

    useEffect(() => {
        let active = true;
        session().then(() => {
            if (active) {
                window.location.replace("/listings");
            }
        }).catch((err: unknown) => {
            if (active && !(err instanceof ApiError && err.status === 401)) {
                setError("Sign-in is temporarily unavailable. Try again.");
            }
        });
        return () => {
            active = false;
        };
    }, []);

    async function send(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        const email = new FormData(event.currentTarget).get("email");
        if (typeof email !== "string" || pending) {
            return;
        }
        setPending(true);
        const result = await requestMagicLink(email);
        if (result.kind === "sent") {
            router.push("/check-email");
        } else {
            setError(result.message);
            setPending(false);
        }
    }

    function jumpToSignUp() {
        const input = document.getElementById("email");
        document.getElementById("get-started")?.scrollIntoView({ behavior: "smooth" });
        if (input instanceof HTMLInputElement) {
            input.focus({ preventScroll: true });
        }
    }

    return (
        <div className="brutal-page">
            <header className="brutal-nav">
                <Link className="brutal-brand" href="/">cents</Link>
                <nav className="brutal-nav-links" aria-label="Primary">
                    <a href="#product">product</a>
                    <a href="#pricing">pricing</a>
                    <a className="brutal-nav-signin" href="#get-started">sign in</a>
                </nav>
            </header>

            <main>
                <section className="brutal-hero" aria-label="Cents overview">
                    <PiggyCanvas />
                    <h1 className="brutal-hero-title">
                        <span className="brutal-hero-word">cents</span>
                    </h1>
                    <div className="brutal-hero-actions">
                        <button
                            className="brutal-btn-primary"
                            onClick={jumpToSignUp}
                            type="button"
                        >
                            get started →
                        </button>
                        <Dialog>
                            <DialogTrigger className="brutal-btn-secondary">
                                ▶ see demo
                            </DialogTrigger>
                            <DialogBackdrop className="brutal-dialog-backdrop" />
                            <DialogContent className="brutal-dialog">
                                <div className="brutal-dialog-head">
                                    <span className="brutal-mono-tag">walkthrough</span>
                                    <DialogClose
                                        aria-label="Close demo"
                                        className="brutal-dialog-close"
                                    >
                                        ✕
                                    </DialogClose>
                                </div>
                                <DialogTitle className="brutal-dialog-title">
                                    One garment. Every marketplace.
                                </DialogTitle>
                                <DialogDescription className="brutal-dialog-desc">
                                    How a Seller goes from a single Canonical Listing to live
                                    Marketplace Listings without retyping a field.
                                </DialogDescription>
                                <ol className="brutal-demo-list">
                                    {DEMO_STEPS.map((item) => (
                                        <li key={item.step} className="brutal-demo-item">
                                            <span className="brutal-mono-tag">[{item.step}]</span>
                                            <div>
                                                <strong>{item.label}</strong>
                                                <p>{item.detail}</p>
                                            </div>
                                        </li>
                                    ))}
                                </ol>
                                <div className="brutal-dialog-foot">
                                    <DialogClose
                                        className="brutal-btn-primary"
                                        onClick={jumpToSignUp}
                                    >
                                        start drafting →
                                    </DialogClose>
                                </div>
                            </DialogContent>
                        </Dialog>
                    </div>
                </section>

                <section className="brutal-section" id="product" aria-labelledby="product-heading">
                    <div className="brutal-section-bar">
                        <span className="brutal-mono-tag">[product]</span>
                        <h2 id="product-heading">List once. Sell everywhere.</h2>
                    </div>
                    <div className="brutal-grid-three">
                        {FEATURES.map((item) => (
                            <article key={item.index} className="brutal-cell">
                                <span className="brutal-mono-tag">[{item.index}]</span>
                                <h3>{item.title}</h3>
                                <p>{item.body}</p>
                            </article>
                        ))}
                    </div>
                </section>

                <section className="brutal-section" id="pricing" aria-labelledby="pricing-heading">
                    <div className="brutal-section-bar">
                        <span className="brutal-mono-tag">[pricing]</span>
                        <h2 id="pricing-heading">Flat rates. Zero commission.</h2>
                    </div>
                    <div className="brutal-grid-two">
                        <article className="brutal-cell">
                            <div className="brutal-plan-head">
                                <span className="brutal-mono-tag">starter</span>
                                <span className="brutal-price">$0</span>
                            </div>
                            <p className="brutal-plan-sub">
                                For solo Sellers organizing their first closet drops.
                            </p>
                            <ul className="brutal-plan-list">
                                <li>Up to 25 Canonical Listings</li>
                                <li>1 Paired Browser profile</li>
                                <li>Manual review on every Publish Run</li>
                            </ul>
                        </article>
                        <article className="brutal-cell brutal-cell-accent">
                            <div className="brutal-plan-head">
                                <span className="brutal-mono-tag brutal-tag-pink">pro</span>
                                <span className="brutal-price">
                                    $19<span className="brutal-price-unit">/mo</span>
                                </span>
                            </div>
                            <p className="brutal-plan-sub">
                                For high-volume resellers moving inventory across marketplaces
                                daily.
                            </p>
                            <ul className="brutal-plan-list">
                                <li>Unlimited Canonical Listings</li>
                                <li>Per-marketplace pricing &amp; taxonomy overrides</li>
                                <li>Batch Publish Runs across your Marketplace Sessions</li>
                            </ul>
                        </article>
                    </div>
                </section>

                <section
                    className="brutal-section brutal-signup-section"
                    id="get-started"
                    aria-labelledby="signup-heading"
                >
                    <div className="brutal-signup-grid">
                        <div className="brutal-signup-copy">
                            <span className="brutal-mono-tag">[get started]</span>
                            <h2 id="signup-heading">Sign up or sign in</h2>
                            <p>
                                No password needed. We&apos;ll email you a secure link so you can
                                start drafting your first Canonical Listing right away.
                            </p>
                        </div>
                        <div className="brutal-signup-card">
                            {error ? (
                                <p className="error-message brutal-error" role="alert">
                                    {error}
                                </p>
                            ) : null}
                            <form className="brutal-form" onSubmit={send} aria-busy={pending}>
                                <label htmlFor="email">Email address</label>
                                <input
                                    disabled={pending}
                                    autoComplete="email"
                                    id="email"
                                    name="email"
                                    placeholder="you@example.com"
                                    required
                                    type="email"
                                />
                                <button
                                    className="brutal-btn-primary brutal-submit"
                                    disabled={pending}
                                    type="submit"
                                >
                                    {pending ? "Sending…" : "Send magic link"}
                                </button>
                            </form>
                            <p className="brutal-login-return">
                                <Link className="brutal-inline-link" href="/login">
                                    Sign in with a password
                                </Link>
                            </p>
                            <p className="brutal-fine-print">
                                By continuing, you agree to use Cents only with marketplace
                                accounts you control.
                            </p>
                        </div>
                    </div>
                </section>
            </main>

            <footer className="brutal-footer">
                <span className="brutal-brand">cents</span>
                <span className="brutal-mono-tag">built for clothing resellers</span>
            </footer>
        </div>
    );
}
