"use strict";
import React from "react";

export default function PrivacyPolicyPage() {
  const lastUpdated = "August 2026";

  return (
    <div className="min-h-screen bg-slate-50 py-12 px-4 sm:px-6 lg:px-8 text-left">
      <div className="max-w-3xl mx-auto bg-white p-8 sm:p-10 rounded-2xl shadow-sm border border-slate-100">
        
        {/* Header Section */}
        <div className="border-b pb-6 mb-8">
          <h1 className="text-3xl font-extrabold text-foreground tracking-tight uppercase">Privacy Policy</h1>
          <p className="text-sm text-slate-400 mt-2">Last Updated: {lastUpdated}</p>
          <p className="text-slate-600 mt-4 leading-relaxed font-medium">
            At <strong>Online Bar</strong>, we appreciate the trust you place in us when shopping for premium beverages.
            This Privacy Policy describes how your personal information is collected, used, and shared when you visit or make a purchase from our storefront.
          </p>
        </div>

        {/* Content Body */}
        <div className="space-y-8 text-sm text-slate-600 leading-relaxed font-medium text-left">
          
          {/* Section 1 */}
          <section>
            <h2 className="text-lg font-bold text-foreground mb-3 uppercase tracking-tight">1. Information We Collect</h2>
            <p className="mb-3 text-slate-500">
              When you visit or purchase from Online Bar, we collect specific details necessary to complete your order and improve your browsing experience:
            </p>
            <ul className="list-disc pl-5 space-y-2 text-slate-500">
              <li><strong>Connection Information:</strong> Your web browser parameters, local IP address, time zone configurations, and relevant tracking cookie details.</li>
              <li><strong>Order Information:</strong> Your full name, delivery address, shipping location details, and a valid telephone number.</li>
              <li><strong>Optional Market product interests:</strong> If you are signed in and separately allow analytics and merchant product insights, we record the Market products and listed prices you view, approximate page scroll depth, and active time on those product pages. We do not record keystrokes or screen contents.</li>
              <li><strong>Optional live location:</strong> If you explicitly opt in, your device can share an anonymous approximate area or precise GPS pin with authorized operations staff while you browse. Precise sharing is optional and requires a separate confirmation.</li>
              <li><strong>Merchant applications:</strong> We use submitted business, contact, location, product and compliance details to review applications. If you separately opt in to account-linked draft saving, only allowlisted business/contact/location details and selected products/prices are saved to your verified account; document files and alcohol identity, licence, payment, signature and compliance-attestation details are excluded. You can remove a saved draft from onboarding.</li>
            </ul>
          </section>

          {/* Section 2 */}
          <section>
            <h2 className="text-lg font-bold text-foreground mb-3 uppercase tracking-tight">2. How We Use Your Information</h2>
            <p className="mb-3 text-slate-500">We utilize your gathered data strictly to fulfill your customer demands:</p>
            <ul className="list-disc pl-5 space-y-2 text-slate-500">
              <li>Arranging delivery, managing local carrier dispatch, and generating order confirmation receipts.</li>
              <li>Communicating order tracking milestones directly to your phone.</li>
              <li>Screening incoming transactions for potential security risks or automated fraud patterns.</li>
              <li>Using an opted-in live location to understand active customer demand and coordinate service. Live pins expire after two minutes without an update; you can stop sharing sooner.</li>
              <li>Showing merchants privacy-protected aggregate Market product-interest reports. A report or audience is hidden unless at least five eligible customers qualify; merchants cannot see individual browsing histories or customer identities.</li>
              <li>Optionally showing an applying merchant aggregate product-demand snapshot for paid or delivered orders within 10 km over the prior 90 days, using only customer sessions with analytics consent. Counts are suppressed below five distinct eligible sessions; no customer identities or individual activity are disclosed.</li>
              <li>Recording coarse merchant-onboarding funnel events and sanitized campaign keys only if an applicant separately opts into onboarding analytics. We do not include application field values, identity details or uploaded documents in these events. Campaign attribution is attached to an application only when that consent is provided.</li>
              <li>Sending relevant in-app product offers only when you also allow promotional in-app notifications. Merchant product-interest data is deleted when you withdraw analytics or merchant product-insight consent and expires after 90 days.</li>
            </ul>
          </section>

          {/* Section 3 - Vital Payment Note */}
          <section className="p-5 bg-indigo-50 border border-indigo-100 rounded-xl">
            <h2 className="text-sm font-bold text-indigo-900 uppercase tracking-wider mb-2">Payment & M-Pesa Security</h2>
            <p className="text-xs leading-relaxed text-indigo-800 font-medium">
              Your security is our absolute priority. Online Bar integration frameworks <strong>never</strong> store your private PIN codes or direct financial credentials.
              All financial executions are handled via direct checkout prompts safely through official mobile carrier infrastructure links (such as Safaricom Daraja STK channels).
            </p>
          </section>

          {/* Section 4 */}
          <section>
            <h2 className="text-lg font-bold text-foreground mb-3 uppercase tracking-tight">3. Data Sharing & Third Parties</h2>
            <p className="text-slate-500">
              We only share your information with localized third parties that are strictly necessary to fulfill your shopping journey (such as providing your delivery details to a dispatch rider). We do not rent, lease, or sell customer databases to any exterior advertisement agencies.
            </p>
          </section>

          {/* Section 5 */}
          <section>
            <h2 className="text-lg font-bold text-foreground mb-3 uppercase tracking-tight">4. Cookies</h2>
            <p className="text-slate-500">
              Our storefront utilizes temporary data cookies to remember items you have added to your bag while moving across pages. Disabling cookies inside your browser preferences may cause your persistent cart items to reset during navigation. You can change analytics, personalization, and marketing preferences in Privacy settings and your profile at any time.
            </p>
          </section>

          {/* Section 6 */}
          <section>
            <h2 className="text-lg font-bold text-foreground mb-3 uppercase tracking-tight">5. Contact Us</h2>
            <p className="text-slate-500">
              For more information regarding our privacy protocols, or if you have any questions regarding your order records, please visit our dedicated contact channel or reach out directly via our support team.
            </p>
          </section>

        </div>

        {/* Brand Signoff */}
        <div className="border-t mt-10 pt-6 text-center">
          <p className="text-xs font-black text-slate-400 tracking-wider uppercase">
            © {new Date().getFullYear()} Online Bar™. All Rights Reserved.
          </p>
        </div>

      </div>
    </div>
  );
}
