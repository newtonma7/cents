"use client";

import { useState } from "react";
import Link from "next/link";
import { listDrafts, logout, session } from "@/lib/api";
import { PageNotice, usePageData } from "@/lib/page-data";

async function loadListings() {
    const { seller } = await session();
    const { listings } = await listDrafts();
    return { seller, listings };
}

export default function ListingsPage() {
    const state = usePageData(loadListings);
    const [logoutPending, setLogoutPending] = useState(false);
    const [logoutError, setLogoutError] = useState(false);

    if (state.kind !== "ready") {
        return <PageNotice kind={state.kind} />;
    }
    const { seller, listings } = state.value;

    async function handleLogout() {
        setLogoutPending(true);
        setLogoutError(false);
        try {
            await logout();
            window.location.replace("/");
        } catch {
            setLogoutPending(false);
            setLogoutError(true);
        }
    }

    return (
        <main className="workspace-shell">
            <header className="workspace-header">
                <Link className="wordmark" href="/listings">cents</Link>
                <div className="seller-account">
                    <span className="seller-email">{seller.email}</span>
                    <Link className="secondary-link account-link" href="/account/password">
                        Password
                    </Link>
                    <div className="logout-control">
                        <button
                            className="logout-button"
                            onClick={handleLogout}
                            disabled={logoutPending}
                        >
                            {logoutPending ? "Signing out…" : "Sign out"}
                        </button>
                        {logoutError ? (
                            <p className="logout-error" role="alert">
                                We could not complete sign out. Try again.
                            </p>
                        ) : null}
                    </div>
                </div>
            </header>
            <section className="listing-section" aria-labelledby="listings-heading">
                <div className="section-heading">
                    <div>
                        <p className="eyebrow">Your inventory</p>
                        <h1 id="listings-heading">Canonical Listings</h1>
                        <p>Prepare one Canonical Listing, then take it to every marketplace.</p>
                    </div>
                    <a className="primary-link" href="/listings/new">
                        Create Canonical Listing
                    </a>
                </div>
                {listings.length === 0 ? (
                    <div className="empty-state">
                        <div className="empty-icon" aria-hidden="true">+</div>
                        <h2>No Canonical Listings yet.</h2>
                        <p>Create your first Canonical Listing to get started.</p>
                    </div>
                ) : (
                    <ul className="listing-grid" aria-label="Your Canonical Listings">
                        {listings.map((listing) => (
                            <li className="listing-card" key={listing.id}>
                                <p className="eyebrow">Draft</p>
                                <h2>
                                    <a href={`/listings/${listing.id}`}>{listing.title}</a>
                                </h2>
                                <p>{listing.description}</p>
                            </li>
                        ))}
                    </ul>
                )}
            </section>
        </main>
    );
}
