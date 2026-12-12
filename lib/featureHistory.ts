export type FeatureAudience = 'all' | 'customer' | 'merchant' | 'rider';

export interface HistoricalFeatureRelease {
  id: string;
  date: string;
  title: string;
  message: string;
  audiences: FeatureAudience[];
}

export const featureHistory: HistoricalFeatureRelease[] = [
  {
    id: '2026-08-online-bar-rebrand',
    date: '2026-08-26',
    title: 'Online Bar platform launch',
    message: 'The platform was rebranded to Online Bar, with refreshed web, admin, and operations experiences.',
    audiences: ['all']
  },
  {
    id: '2026-08-customer-journey-analytics',
    date: '2026-08-28',
    title: 'Consent-aware customer journey analytics',
    message: 'Added first-party browsing and purchase journey insights with consent controls and behavioral analytics.',
    audiences: ['merchant']
  },
  {
    id: '2026-09-affiliate-network',
    date: '2026-09-07',
    title: 'Affiliate and partner network',
    message: 'Launched partner referrals, conversion-based tiers, and affiliate performance reporting.',
    audiences: ['merchant']
  },
  {
    id: '2026-09-city-pulse',
    date: '2026-09-09',
    title: 'City Pulse updates',
    message: 'Added a managed local discovery feed for city news, events, and activity.',
    audiences: ['customer']
  },
  {
    id: '2026-09-taste-dna',
    date: '2026-09-10',
    title: 'Taste preferences and product discovery',
    message: 'Added customer taste preferences, product discovery signals, and installable app shortcuts.',
    audiences: ['customer']
  },
  {
    id: '2026-09-experience-notifications',
    date: '2026-09-14',
    title: 'In-app experience notifications',
    message: 'Added real-time, template-based notifications for relevant customer experiences.',
    audiences: ['customer']
  },
  {
    id: '2026-09-content-publishing',
    date: '2026-09-15',
    title: 'Multi-channel content publishing',
    message: 'Added a shared content calendar and publishing controls for coordinated product and campaign updates.',
    audiences: ['merchant']
  },
  {
    id: '2026-09-gifting',
    date: '2026-09-15',
    title: 'Gifting and corporate orders',
    message: 'Added gift messages, a gift-box flow, recipient inbox features, and corporate gifting tools.',
    audiences: ['customer']
  },
  {
    id: '2026-09-city-intelligence',
    date: '2026-09-15',
    title: 'City activity and configurable dashboards',
    message: 'Added live local activity views, customizable workspaces, and trend insights.',
    audiences: ['merchant']
  },
  {
    id: '2026-09-delivery-intelligence',
    date: '2026-09-15',
    title: 'Delivery and dispatch intelligence',
    message: 'Added dispatch planning with route, traffic, and fuel considerations.',
    audiences: ['merchant', 'rider']
  },
  {
    id: '2026-09-loyalty-and-restock',
    date: '2026-09-15',
    title: 'Loyalty and replenishment tools',
    message: 'Expanded loyalty milestones and repeat-order tools, with predictive restock signals for operations.',
    audiences: ['customer', 'merchant']
  },
  {
    id: '2026-09-installable-app',
    date: '2026-09-16',
    title: 'Installable app and shortcuts',
    message: 'Added progressive web app installation support and home-screen shortcuts.',
    audiences: ['all']
  },
  {
    id: '2026-09-customer-360',
    date: '2026-09-18',
    title: 'Customer 360 profile',
    message: 'Added a consent-aware customer timeline and profile view to help authorized teams understand service journeys.',
    audiences: ['merchant']
  },
  {
    id: '2026-09-beverage-and-bite',
    date: '2026-09-25',
    title: 'Beverage and Bite storefronts',
    message: 'Added dedicated beverage and quick-food discovery, menu controls, and WhatsApp messaging integration.',
    audiences: ['customer', 'merchant']
  },
  {
    id: '2026-09-gift-checkout',
    date: '2026-09-29',
    title: 'Gift checkout and analytics workspaces',
    message: 'Connected gift messages to checkout and added live reporting across analytics workspaces.',
    audiences: ['customer', 'merchant']
  },
  {
    id: '2026-10-merchant-operations',
    date: '2026-10-06',
    title: 'Merchant store and operations tools',
    message: 'Added merchant store management, operations workflows, and privacy-conscious demand insights.',
    audiences: ['merchant']
  },
  {
    id: '2026-10-product-pricing',
    date: '2026-10-07',
    title: 'Product sizes and flexible pricing',
    message: 'Added size-based product pricing and controls for managing homepage content.',
    audiences: ['merchant']
  },
  {
    id: '2026-10-waitlist-tools',
    date: '2026-10-08',
    title: 'Waitlist and launch tools',
    message: 'Added waitlist content management, signup widgets, sharing, and launch operations.',
    audiences: ['customer']
  },
  {
    id: '2026-10-referrals',
    date: '2026-10-11',
    title: 'Referral rewards and growth reporting',
    message: 'Added member referral rewards, referral network views, and campaign performance reporting.',
    audiences: ['customer', 'merchant']
  },
  {
    id: '2026-10-market-and-fit-studio',
    date: '2026-10-14',
    title: 'Apex Market and Fit Studio',
    message: 'Added dedicated marketplace and Fit Studio experiences with listing, offer, and booking controls.',
    audiences: ['customer', 'merchant']
  },
  {
    id: '2026-10-events-ticketing',
    date: '2026-10-15',
    title: 'Events and ticketing',
    message: 'Added event discovery, verified ticket checkout, digital ticket wallets, and event scanning tools.',
    audiences: ['customer', 'merchant']
  },
  {
    id: '2026-10-merchant-workspace',
    date: '2026-10-17',
    title: 'Merchant partner workspace',
    message: 'Added a dedicated partner workspace and tools for managing products, availability, and orders.',
    audiences: ['merchant']
  },
  {
    id: '2026-10-live-delivery',
    date: '2026-10-18',
    title: 'Opt-in live delivery tracking',
    message: 'Added secure, consent-based live delivery tracking and improved delivery task controls.',
    audiences: ['customer', 'rider']
  },
  {
    id: '2026-10-demand-and-promotions',
    date: '2026-10-19',
    title: 'Demand maps and promotion profitability',
    message: 'Added consent-aware demand insights and tools to understand promotion profitability.',
    audiences: ['merchant']
  },
  {
    id: '2026-10-payments-reviews-receipts',
    date: '2026-10-22',
    title: 'Ticket payments, receipts, and verified reviews',
    message: 'Added PayHero ticket payments, automated receipts, product pairing suggestions, and verified-purchase reviews.',
    audiences: ['customer', 'merchant']
  },
  {
    id: '2026-10-halloween-market',
    date: '2026-10-24',
    title: 'Seasonal events and marketplace',
    message: 'Added Halloween event discovery, ticket promotions, and seasonal marketplace content.',
    audiences: ['customer']
  },
  {
    id: '2026-10-launch-communications',
    date: '2026-10-26',
    title: 'Launch communications and invitations',
    message: 'Added gated launch controls, invitation campaigns, and email and SMS administration tools.',
    audiences: ['customer', 'merchant']
  },
  {
    id: '2026-10-insights-and-vendor-scorecards',
    date: '2026-10-29',
    title: 'Consent-aware insights and vendor scorecards',
    message: 'Added consent-aware taste insights, real vendor performance scorecards, and admin-controlled storefront content.',
    audiences: ['merchant']
  },
  {
    id: '2026-10-order-workflows',
    date: '2026-10-30',
    title: 'Connected order and event workflows',
    message: 'Connected ticketing and order workflows and added private partner onboarding.',
    audiences: ['merchant']
  },
  {
    id: '2026-11-merchant-branches',
    date: '2026-11-02',
    title: 'Merchant branches and priced offers',
    message: 'Added branch management, merchant offers, live operations views, and consent-based customer journeys.',
    audiences: ['merchant']
  },
  {
    id: '2026-11-delivery-zones-and-checkout',
    date: '2026-11-03',
    title: 'Delivery zones and checkout improvements',
    message: 'Added configurable delivery zones and fees, customer loyalty profile tools, and PayHero checkout.',
    audiences: ['customer', 'merchant']
  },
  {
    id: '2026-11-partner-and-rider-onboarding',
    date: '2026-11-06',
    title: 'Partner and rider onboarding',
    message: 'Added guided food and liquor partner onboarding, partner terminals, and rider profiles with live order context.',
    audiences: ['merchant', 'rider']
  },
  {
    id: '2026-11-inventory-and-alerts',
    date: '2026-11-08',
    title: 'Catalog, inventory, and order alerts',
    message: 'Added merchant catalog and stock controls, application approvals, and order alerts.',
    audiences: ['merchant']
  },
  {
    id: '2026-11-sales-dispatch-payments',
    date: '2026-11-09',
    title: 'Sales, stock, dispatch, and payment controls',
    message: 'Connected merchant sales and inventory to dispatch signals and added selectable checkout payment gateways.',
    audiences: ['merchant']
  },
  {
    id: '2026-11-fulfillment-and-recovery',
    date: '2026-11-16',
    title: 'Fulfillment and checkout recovery',
    message: 'Added fulfillment automation, order-flow visibility, checkout recovery, and store analytics.',
    audiences: ['customer', 'merchant', 'rider']
  },
  {
    id: '2026-11-game-night',
    date: '2026-11-21',
    title: 'Game Night discovery',
    message: 'Added personalized Game Night discovery, classic game setup, and online room analytics.',
    audiences: ['customer']
  },
  {
    id: '2026-11-customer-campaigns',
    date: '2026-11-23',
    title: 'Customer campaigns and game promotions',
    message: 'Added customer campaign controls and configurable promotions around Game Night.',
    audiences: ['customer', 'merchant']
  },
  {
    id: '2026-11-concierge-checkout',
    date: '2026-11-28',
    title: 'Concierge checkout and storefront media',
    message: 'Added homepage photo controls and connected concierge product discovery to checkout.',
    audiences: ['customer']
  },
  {
    id: '2026-12-seasonal-storefront',
    date: '2026-12-03',
    title: 'Admin-controlled Christmas storefront',
    message: 'Added seasonal themes, animations, and music controls for the Christmas storefront.',
    audiences: ['customer']
  },
  {
    id: '2026-12-customer-push',
    date: '2026-12-04',
    title: 'Customer push notifications',
    message: 'Improved customer push notification enrollment and delivery.',
    audiences: ['customer']
  },
  {
    id: '2026-12-merchant-staff',
    date: '2026-12-08',
    title: 'Merchant staff access and compliance',
    message: 'Added merchant staff accounts, workspace roles, and compliance controls.',
    audiences: ['merchant']
  },
  {
    id: '2026-12-stock-alerts-and-split-payments',
    date: '2026-12-09',
    title: 'Smart stock alerts and split payments',
    message: 'Added merchant stock alerts, split-payment checkout, and merchant pilot plans.',
    audiences: ['customer', 'merchant']
  },
  {
    id: '2026-12-customer-insights-and-accounting',
    date: '2026-12-12',
    title: 'Customer insights and finance accounting',
    message: 'Added customer behavior analytics, retention insights, and finance tools for costs, pricing, and profit scenarios.',
    audiences: ['merchant']
  },
  {
    id: '2026-12-feature-notification-board',
    date: '2026-12-12',
    title: 'Feature release and notification board',
    message: 'Added audience-targeted feature release notes and a merchant board to keep partners informed about new capabilities.',
    audiences: ['all', 'merchant']
  }
];
