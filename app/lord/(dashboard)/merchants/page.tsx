'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import {
  AlertCircle,
  ArrowUpRight,
  BarChart3,
  CheckCircle2,
  Clock3,
  CreditCard,
  FileText,
  Loader2,
  RefreshCcw,
  ShieldCheck,
  Store,
  XCircle
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import PrivateDocumentPreview from '@/components/admin/PrivateDocumentPreview';
import { getMissingMerchantDocumentTypes, isFoodBusinessType, merchantBusinessTypes, type MerchantApplicationDocument, type MerchantApplicationStatus, type MerchantBusinessType } from '@/lib/merchantApplications';

interface Requirement {
  id: string;
  business_type: string;
  county: string;
  document_type: string;
  label: string;
  is_required: boolean;
  is_active: boolean;
}
interface ExpiringDocument {
  applicationId: string;
  merchantCode: string | null;
  businessName: string;
  businessType: string;
  county: string;
  town: string;
  documentId: string;
  documentType: string;
  documentName: string;
  expiresAt: string;
  expired: boolean;
}

interface AdminPayoutDestination {
  id: string;
  applicationId: string;
  method: 'mpesa' | 'bank';
  payeeName: string;
  mpesaPhone?: string;
  bankName?: string;
  branchName?: string;
  accountNumber?: string;
  accountLastFour: string;
  status: 'pending_review' | 'verified' | 'rejected';
  submittedAt: string;
  reviewedAt: string | null;
  reviewedBy: string | null;
  reviewNote: string | null;
}

interface PendingMerchantPayoutDestination {
  id: string;
  applicationId: string;
  businessName: string;
  method: 'mpesa' | 'bank';
  accountLastFour: string;
  status: 'pending_review';
  submittedAt: string;
}

interface Application {
  id: string;
  merchant_code: string | null;
  vendor_type?: 'retailer' | 'wholesaler' | 'street_food' | null;
  business_name: string;
  trading_name: string | null;
  business_type: MerchantBusinessType;
  email: string;
  phone: string;
  owner_name: string;
  owner_role: string;
  address: string;
  country: string;
  county: string;
  town: string;
  operating_areas: string[];
  operating_hours?: Record<string, string>;
  cuisine_or_category?: string | null;
  preparation_capacity?: number | null;
  delivery_radius_km?: number | null;
  collection_available?: boolean;
  documents?: MerchantApplicationDocument[];
  documents_deferred?: boolean;
  documents_due_at?: string | null;
  requiredDocuments?: string[];
  offered_goods_pricing?: Array<{
    product_id: number;
    product_name: string;
    price: number;
    currency: string;
  }>;
  alcohol_onboarding?: {
    mpesaTill?: string;
    mpesaRegisteredName?: string;
    manualReview?: Record<string, unknown>;
  } | null;
  status: MerchantApplicationStatus;
  review_note?: string | null;
  submitted_at: string;
  reviewed_at?: string | null;
  reviewed_by?: string | null;
}

interface ApplicationEvent {
  id: number;
  event_type: string;
  actor: string;
  details: Record<string, unknown>;
  created_at: string;
}

const alcoholManualChecks = [
  { key: 'identity_verified', label: 'Identity document and selfie checked against the applicant', detail: 'Open and compare the submitted ID and selfie. Do not mark complete based on the declaration alone.' },
  { key: 'county_licence_verified', label: 'County alcohol licence is present, current, and matches this business', detail: 'Check the document, business identity, location, and expiry.' },
  { key: 'online_licence_verified', label: 'Online alcohol licence is present and current', detail: 'Confirm the online licence belongs to this seller and is still valid.' },
  { key: 'till_name_verified', label: 'M-Pesa till number and registered name independently confirmed', detail: 'The submitted till name is not verified by the application; confirm it through an approved source.' },
  { key: 'premises_distance_verified', label: 'Premises location and restricted-site distance verified', detail: 'Use the actual premises location and required local compliance process; the applicant-reported distance is not proof.' },
  { key: 'excise_and_supplier_documents_verified', label: 'Excise stamps and supplier evidence checked', detail: 'Review the submitted evidence and confirm required supplier documentation.' }
] as const;

const labels: Record<string, string> = {
  bar: 'Bar / venue',
  kitchen: 'Kitchen',
  restaurant: 'Restaurant',
  food_vendor: 'Food vendor',
  supplier: 'Supplier',
  delivery_partner: 'Delivery partner',
  business_registration: 'Business registration',
  county_license: 'County licence',
  liquor_licence: 'Alcohol retail licence',
  wholesale_licence: 'Alcohol wholesale licence',
  online_alcohol_licence: 'Online alcohol licence',
  government_id: 'Government ID',
  selfie_photo: 'Applicant selfie',
  shopfront_photo: 'Shopfront photo',
  business_permit: 'Business permit',
  kra_pin: 'KRA PIN document',
  supplier_invoice: 'Supplier invoice',
  food_hygiene: 'Food hygiene',
  tax_document: 'Tax / business info',
  premises_document: 'Premises documentation',
  other_permit: 'Other permit',
  submitted: 'Submitted',
  under_review: 'Under review',
  information_requested: 'More information required',
  approved: 'Approved',
  rejected: 'Rejected',
  suspended: 'Suspended',
  expired: 'Expired',
  availability_updated: 'Availability updated'
};

function statusClass(status: MerchantApplicationStatus) {
  if (status === 'approved') return 'bg-emerald-100 text-emerald-800';
  if (status === 'rejected' || status === 'suspended' || status === 'expired') return 'bg-rose-100 text-rose-800';
  if (status === 'information_requested') return 'bg-amber-100 text-amber-800';
  return 'bg-sky-100 text-sky-800';
}

function requiredDocs(application: Application) {
  if (application.requiredDocuments) return application.requiredDocuments;
  return isFoodBusinessType(application.business_type)
    ? ['business_registration', 'county_license', 'food_hygiene']
    : ['business_registration', 'county_license'];
}

function missingRequiredDocs(application: Application) {
  return getMissingMerchantDocumentTypes(requiredDocs(application), application.documents || []);
}

export default function MerchantApplicationsPage() {
  const searchParams = useSearchParams();
  const requestedApplicationId = searchParams.get('application');
  const [applications, setApplications] = useState<Application[]>([]);
  const [totalApplicationCount, setTotalApplicationCount] = useState(0);
  const [loadingMoreApplications, setLoadingMoreApplications] = useState(false);
  const loadedApplicationsCount = useRef(0);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selected, setSelected] = useState<Application | null>(null);
  const [events, setEvents] = useState<ApplicationEvent[]>([]);
  const [statusFilter, setStatusFilter] = useState('');
  const [search, setSearch] = useState('');
  const [note, setNote] = useState('');
  const [loading, setLoading] = useState(true);
  const [detailLoading, setDetailLoading] = useState(false);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [vendorWorkspaceUrl, setVendorWorkspaceUrl] = useState('');
  const [requirements, setRequirements] = useState<Requirement[]>([]);
  const [requirementsLoading, setRequirementsLoading] = useState(false);
  const [expiries, setExpiries] = useState<ExpiringDocument[]>([]);
  const [newRequirement, setNewRequirement] = useState({
    businessType: '*',
    county: '*',
    documentType: 'other_permit',
    label: 'Other applicable permit',
    required: false,
    active: true
  });
  const [documentDeferralAllowed, setDocumentDeferralAllowed] = useState(false);
  const [documentPolicyLoading, setDocumentPolicyLoading] = useState(true);
  const [savingDocumentPolicy, setSavingDocumentPolicy] = useState(false);
  const [documentUploadUrl, setDocumentUploadUrl] = useState('');
  const [requestingDocumentLink, setRequestingDocumentLink] = useState(false);
  const [alcoholChecksByApplication, setAlcoholChecksByApplication] = useState<Record<string, Record<string, boolean>>>({});
  const [documentPreview, setDocumentPreview] = useState<{ name: string; url: string; contentType: string } | null>(null);
  const [adminPayoutDestination, setAdminPayoutDestination] = useState<AdminPayoutDestination | null>(null);
  const [payoutDestinationError, setPayoutDestinationError] = useState('');
  const [payoutDestinationWorking, setPayoutDestinationWorking] = useState(false);
  const [confirmedPayoutVerification, setConfirmedPayoutVerification] = useState(false);
  const [pendingPayoutDestinations, setPendingPayoutDestinations] = useState<PendingMerchantPayoutDestination[]>([]);
  const [payoutQueueError, setPayoutQueueError] = useState('');

  const fetchApplications = useCallback(async (append = false) => {
    if (append) setLoadingMoreApplications(true);
    else {
      loadedApplicationsCount.current = 0;
      setLoading(true);
      setError(null);
    }
    try {
      const offset = append ? loadedApplicationsCount.current : 0;
      const response = await fetch(`/api/admin/merchant-applications?offset=${offset}`, { cache: 'no-store' });
      const result = await response.json() as {
        applications?: Application[];
        totalCount?: number;
        error?: string;
      };
      if (!response.ok) throw new Error(result.error || 'Applications could not be loaded.');
      const rows = result.applications || [];
      loadedApplicationsCount.current = offset + rows.length;
      setApplications(current => append ? [...current, ...rows] : rows);
      setTotalApplicationCount(result.totalCount || 0);
      try {
        const payoutResponse = await fetch('/api/admin/merchant-payout-destinations?status=pending_review', { cache: 'no-store' });
        const payoutResult = await payoutResponse.json() as {
          destinations?: PendingMerchantPayoutDestination[];
          error?: string;
        };
        if (payoutResponse.status === 403) {
          setPendingPayoutDestinations([]);
          setPayoutQueueError('');
        } else if (!payoutResponse.ok) {
          throw new Error(payoutResult.error || 'Pending payout destination queue could not be loaded.');
        } else {
          setPendingPayoutDestinations(payoutResult.destinations || []);
          setPayoutQueueError('');
        }
      } catch (queueError) {
        setPayoutQueueError(queueError instanceof Error ? queueError.message : 'Pending payout destination queue could not be loaded.');
      }
    } catch (fetchError) {
      setError(fetchError instanceof Error ? fetchError.message : 'Applications could not be loaded.');
    } finally {
      if (append) setLoadingMoreApplications(false);
      else setLoading(false);
    }
  }, []);

  const fetchDetail = useCallback(async (id: string) => {
    setSelectedId(id);
    setSelected(null);
    setDetailLoading(true);
    setError(null);
    try {
      const response = await fetch(`/api/admin/merchant-applications?id=${encodeURIComponent(id)}`, { cache: 'no-store' });
      const result = await response.json() as { application?: Application; events?: ApplicationEvent[]; error?: string };
      if (!response.ok || !result.application) throw new Error(result.error || 'Application detail could not be loaded.');
      setSelected(result.application);
      setEvents(result.events || []);
      setAdminPayoutDestination(null);
      setPayoutDestinationError('');
      setConfirmedPayoutVerification(false);
      if (result.application.status === 'approved') {
        const payoutResponse = await fetch(`/api/admin/merchant-payout-destinations?applicationId=${encodeURIComponent(id)}`, { cache: 'no-store' });
        const payoutResult = await payoutResponse.json() as {
          destination?: AdminPayoutDestination | null;
          unavailableReason?: string;
          error?: string;
        };
        if (payoutResponse.ok) {
          setAdminPayoutDestination(payoutResult.destination || null);
          if (payoutResult.unavailableReason) setPayoutDestinationError(payoutResult.unavailableReason);
        } else {
          setPayoutDestinationError(payoutResult.error || 'Payout destination access is unavailable.');
        }
      }
    } catch (fetchError) {
      setError(fetchError instanceof Error ? fetchError.message : 'Application detail could not be loaded.');
    } finally {
      setDetailLoading(false);
    }
  }, []);

  const reviewPayoutDestination = async (status: 'verified' | 'rejected') => {
    if (!selected || !adminPayoutDestination || adminPayoutDestination.status !== 'pending_review') return;
    if (status === 'verified' && !confirmedPayoutVerification) {
      setPayoutDestinationError('Confirm you independently verified the account holder and destination before marking it verified.');
      return;
    }
    const note = status === 'rejected'
      ? window.prompt('Explain what the merchant must correct (at least 5 characters):', '')
      : '';
    if (status === 'rejected' && (note === null || note.trim().length < 5)) return;
    setPayoutDestinationWorking(true);
    setPayoutDestinationError('');
    setMessage(null);
    try {
      const response = await fetch('/api/admin/merchant-payout-destinations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          applicationId: selected.id,
          destinationId: adminPayoutDestination.id,
          status,
          note: note || undefined,
          independentlyVerified: status === 'verified' && confirmedPayoutVerification
        })
      });
      const result = await response.json() as {
        destination?: { status: AdminPayoutDestination['status'] };
        error?: string;
      };
      if (!response.ok || !result.destination) {
        throw new Error(result.error || 'Payout destination review could not be saved.');
      }
      setMessage(status === 'verified'
        ? 'Payout destination verified. This does not initiate a payout.'
        : 'Correction requested. The merchant must submit updated details for review.');
      await fetchDetail(selected.id);
    } catch (reviewError) {
      setPayoutDestinationError(reviewError instanceof Error ? reviewError.message : 'Payout destination review could not be saved.');
    } finally {
      setPayoutDestinationWorking(false);
    }
  };

  useEffect(() => {
    const refresh = () => {
      void fetchApplications();
    };
    refresh();
    const interval = window.setInterval(refresh, 60_000);
    window.addEventListener('focus', refresh);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener('focus', refresh);
    };
  }, [fetchApplications]);

  useEffect(() => {
    if (requestedApplicationId && !loading && selectedId !== requestedApplicationId) {
      void fetchDetail(requestedApplicationId);
    }
  }, [fetchDetail, loading, requestedApplicationId, selectedId]);

  const fetchDocumentPolicy = useCallback(async () => {
    setDocumentPolicyLoading(true);
    try {
      const response = await fetch('/api/admin/merchant-onboarding-controls', { cache: 'no-store' });
      const result = await response.json() as { controls?: { allow_document_deferral: boolean }; error?: string };
      if (!response.ok || !result.controls) throw new Error(result.error || 'Document upload policy could not be loaded.');
      setDocumentDeferralAllowed(result.controls.allow_document_deferral);
    } catch (policyError) {
      setError(policyError instanceof Error ? policyError.message : 'Document upload policy could not be loaded.');
    } finally {
      setDocumentPolicyLoading(false);
    }
  }, []);

  useEffect(() => { void fetchDocumentPolicy(); }, [fetchDocumentPolicy]);

  useEffect(() => {
    fetch('/api/admin/merchant-applications?compliance=1', { cache: 'no-store' })
      .then(async response => {
        const payload = await response.json() as { documents?: ExpiringDocument[]; error?: string };
        if (!response.ok) throw new Error(payload.error || 'Compliance expiry data could not be loaded.');
        setExpiries(payload.documents || []);
      })
      .catch(loadError => setError(loadError instanceof Error ? loadError.message : 'Compliance expiry data could not be loaded.'));
  }, []);

  const updateDocumentPolicy = async (allowDocumentDeferral: boolean) => {
    setSavingDocumentPolicy(true);
    setError(null);
    setMessage(null);
    try {
      const response = await fetch('/api/admin/merchant-onboarding-controls', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ allowDocumentDeferral })
      });
      const result = await response.json() as { controls?: { allow_document_deferral: boolean }; error?: string };
      if (!response.ok || !result.controls) throw new Error(result.error || 'Document upload policy could not be saved.');
      setDocumentDeferralAllowed(result.controls.allow_document_deferral);
      setMessage(allowDocumentDeferral
        ? 'Applicants may now defer document uploads. Approval remains blocked until required documents are verified.'
        : 'Required document uploads are now enforced during application submission.');
    } catch (policyError) {
      setError(policyError instanceof Error ? policyError.message : 'Document upload policy could not be saved.');
    } finally {
      setSavingDocumentPolicy(false);
    }
  };

  const requestMissingDocuments = async () => {
    if (!selected) return;
    setRequestingDocumentLink(true);
    setDocumentUploadUrl('');
    setError(null);
    setMessage(null);
    try {
      const response = await fetch('/api/admin/merchant-applications', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'create_document_upload_link', id: selected.id })
      });
      const result = await response.json() as { url?: string; emailSent?: boolean; emailWarning?: string; error?: string };
      if (!response.ok || !result.url) throw new Error(result.error || 'A secure document upload link could not be created.');
      setDocumentUploadUrl(result.url);
      setMessage(result.emailSent ? `Secure upload link emailed to ${selected.email}.` : result.emailWarning || 'Secure upload link created.');
      await fetchDetail(selected.id);
    } catch (linkError) {
      setError(linkError instanceof Error ? linkError.message : 'A secure document upload link could not be created.');
    } finally {
      setRequestingDocumentLink(false);
    }
  };

  const filteredApplications = useMemo(() => {
    const term = search.trim().toLowerCase();
    return applications.filter(application => (!statusFilter || application.status === statusFilter) && (!term || [
      application.business_name,
      application.trading_name || '',
      application.email,
      application.phone,
      application.county,
      application.town,
      application.merchant_code || ''
    ].some(value => value.toLowerCase().includes(term))));
  }, [applications, search, statusFilter]);

  const openDocument = async (document: MerchantApplicationDocument) => {
    if (!selected) return;
    try {
      const response = await fetch(`/api/admin/merchant-applications?id=${encodeURIComponent(selected.id)}&document=${encodeURIComponent(document.id)}`, { cache: 'no-store' });
      const result = await response.json() as { url?: string; error?: string };
      if (!response.ok || !result.url) throw new Error(result.error || 'Document could not be opened.');
      setDocumentPreview({ name: document.name, url: result.url, contentType: document.contentType || 'application/octet-stream' });
    } catch (openError) {
      setError(openError instanceof Error ? openError.message : 'Document could not be opened.');
    }
  };

  const changeStatus = async (status: MerchantApplicationStatus) => {
    if (!selected) return;
    const isAlcoholRetailer = selected.business_type === 'bar'
      && selected.vendor_type === 'retailer'
      && Boolean(selected.alcohol_onboarding);
    const alcoholChecks = Object.fromEntries(alcoholManualChecks.map(({ key }) => [
      key,
      alcoholChecksByApplication[selected.id]?.[key]
        ?? (selected.alcohol_onboarding?.manualReview?.[key] === true)
    ]));
    if (status === 'approved') {
      const missing = missingRequiredDocs(selected);
      if (missing.length) {
        setError(`Approval is blocked until required documents are present and current: ${missing.map(type => labels[type] || type).join(', ')}.`);
        return;
      }
      if (isAlcoholRetailer && alcoholManualChecks.some(check => alcoholChecks[check.key] !== true)) {
        setError('Complete all six alcohol verification checks after reviewing the actual evidence before approval.');
        return;
      }
    }
    if (['information_requested', 'rejected', 'suspended', 'expired'].includes(status) && note.trim().length < 5) {
      setError('Add a review note of at least 5 characters before this action.');
      return;
    }
    setWorking(true);
    setError(null);
    setMessage(null);
    setVendorWorkspaceUrl('');
    try {
      const response = await fetch('/api/admin/merchant-applications', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: selected.id,
          status,
          note,
          ...(status === 'approved' && isAlcoholRetailer ? { alcoholChecks } : {})
        })
      });
      const result = await response.json() as {
        application?: Application;
        vendorUrl?: string;
        emailSent?: boolean;
        emailWarning?: string;
        error?: string;
      };
      if (!response.ok || !result.application) throw new Error(result.error || 'Review decision could not be saved.');
      if (status === 'approved' && result.vendorUrl) setVendorWorkspaceUrl(result.vendorUrl);
      setMessage(status === 'approved'
        ? result.emailSent
          ? 'Application approved. The vendor workspace link was emailed to the merchant.'
          : 'Application approved.'
        : `Application updated: ${labels[status]}.`);
      setNote('');
      await Promise.all([fetchApplications(), fetchDetail(selected.id)]);
      window.dispatchEvent(new Event('merchant-submissions-updated'));
      if (status === 'approved' && result.emailWarning) setError(result.emailWarning);
      const complianceResponse = await fetch('/api/admin/merchant-applications?compliance=1', { cache: 'no-store' });
      const compliancePayload = await complianceResponse.json() as { documents?: ExpiringDocument[]; error?: string };
      if (!complianceResponse.ok) throw new Error(compliancePayload.error || 'Compliance expiry data could not be refreshed.');
      setExpiries(compliancePayload.documents || []);
    } catch (updateError) {
      setError(updateError instanceof Error ? updateError.message : 'Review decision could not be saved.');
    } finally {
      setWorking(false);
    }
  };

  const count = (status: MerchantApplicationStatus) => applications.filter(application => application.status === status).length;

  const fetchRequirements = async () => {
    setRequirementsLoading(true);
    try {
      const response = await fetch('/api/admin/merchant-document-requirements', { cache: 'no-store' });
      const payload = await response.json() as { requirements?: Requirement[]; error?: string };
      if (!response.ok) throw new Error(payload.error || 'Document checklist configuration could not be loaded.');
      setRequirements(payload.requirements || []);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Document checklist configuration could not be loaded.');
    } finally {
      setRequirementsLoading(false);
    }
  };

  const updateRequirement = async (requirement: Requirement, patch: Partial<Pick<Requirement, 'is_required' | 'is_active'>>) => {
    setError(null);
    try {
      const response = await fetch('/api/admin/merchant-document-requirements', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: requirement.id, ...patch })
      });
      const payload = await response.json() as { requirement?: Requirement; error?: string };
      if (!response.ok || !payload.requirement) throw new Error(payload.error || 'Checklist rule could not be updated.');
      setRequirements(current => current.map(item => item.id === requirement.id ? payload.requirement! : item));
      setMessage('Document checklist rule updated.');
    } catch (updateError) {
      setError(updateError instanceof Error ? updateError.message : 'Checklist rule could not be updated.');
    }
  };

  const addRequirement = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);
    try {
      const response = await fetch('/api/admin/merchant-document-requirements', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(newRequirement)
      });
      const payload = await response.json() as { requirement?: Requirement; error?: string };
      if (!response.ok || !payload.requirement) throw new Error(payload.error || 'Checklist rule could not be created.');
      setRequirements(current => [...current, payload.requirement!].sort((left, right) =>
        `${left.county}:${left.business_type}:${left.document_type}`.localeCompare(`${right.county}:${right.business_type}:${right.document_type}`)
      ));
      setMessage('Document checklist rule created.');
    } catch (createError) {
      setError(createError instanceof Error ? createError.message : 'Checklist rule could not be created.');
    }
  };

  const isSelectedAlcoholRetailer = selected?.business_type === 'bar'
    && selected.vendor_type === 'retailer'
    && Boolean(selected.alcohol_onboarding);
  const selectedAlcoholChecks = selected ? alcoholChecksByApplication[selected.id] || {} : {};
  const missingSelectedDocuments = selected ? missingRequiredDocs(selected) : [];
  const alcoholChecksComplete = !isSelectedAlcoholRetailer || alcoholManualChecks.every(check =>
    selectedAlcoholChecks[check.key] === true
    || selected?.alcohol_onboarding?.manualReview?.[check.key] === true
  );
  const canApproveSelected = Boolean(selected && missingSelectedDocuments.length === 0 && alcoholChecksComplete);

  return (
    <div className="min-h-screen bg-slate-50 p-4 pb-24 text-left sm:p-8">
      <header className="mb-8 flex flex-col gap-5 border-b border-slate-200 pb-6 md:flex-row md:items-end md:justify-between">
        <div>
          <p className="mb-2 flex items-center gap-2 text-[10px] font-black uppercase tracking-[0.25em] text-primary">
            <Store size={15} /> Merchant network
          </p>
          <h1 className="text-3xl font-black uppercase tracking-tight text-slate-900 sm:text-4xl">Merchant submissions</h1>
          <p className="mt-2 text-sm text-slate-600">Review new applications, business details, documents, and offered prices in one place.</p>
        </div>

        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => void fetchApplications()} disabled={loading} className="h-11 rounded-xl">
            <RefreshCcw size={15} className={`mr-2 ${loading ? 'animate-spin' : ''}`} /> Refresh
          </Button>
          <Link href="/lord/merchant-onboarding-insights" className="inline-flex h-11 items-center rounded-xl border border-slate-300 bg-white px-4 text-xs font-black uppercase text-slate-800">
            Funnel report <BarChart3 size={15} className="ml-2" />
          </Link>
          <a href="/merchant/onboarding" target="_blank" rel="noreferrer" className="inline-flex h-11 items-center rounded-xl bg-primary px-4 text-xs font-black uppercase text-white">
            Application link <ArrowUpRight size={15} className="ml-2" />
          </a>
        </div>
      </header>

      <Card className="mb-6 rounded-2xl border border-amber-200 bg-amber-50 p-4 shadow-none">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="font-black uppercase text-amber-950">Compliance expiry watch</p>
          <span className="rounded-full bg-white px-3 py-1 text-xs font-black text-amber-900">
            {expiries.filter(document => document.expired).length} expired · {expiries.filter(document => !document.expired).length} due within 30 days
          </span>
        </div>
        {expiries.length > 0 ? (
          <div className="mt-3 grid gap-2 md:grid-cols-2">
            {expiries.slice(0, 20).map(document => (
              <button key={`${document.applicationId}:${document.documentId}`} onClick={() => void fetchDetail(document.applicationId)} className="rounded-xl border border-amber-200 bg-white p-3 text-left text-xs hover:bg-amber-100">
                <span className="font-black">{document.businessName}</span> · {labels[document.documentType] || document.documentName} · {document.expired ? <strong className="text-rose-700">EXPIRED</strong> : `expires ${document.expiresAt}`}<span className="block text-slate-500">{document.town}, {document.county}</span>
              </button>
            ))}
          </div>
        ) : <p className="mt-2 text-xs text-amber-900">No document expiry dates within the next 30 days are recorded.</p>}
      </Card>

      {pendingPayoutDestinations.length > 0 && (
        <Card className="mb-6 rounded-2xl border border-emerald-200 bg-emerald-50 p-4 shadow-none">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-black uppercase text-emerald-950">Payout destinations awaiting finance review</h2>
              <p className="mt-1 text-xs text-emerald-900">Confirm each recipient independently before verifying. Full details are shown only after opening a business record.</p>
            </div>
            <span className="rounded-full bg-white px-3 py-1 text-xs font-black text-emerald-900">{pendingPayoutDestinations.length} pending</span>
          </div>
          <div className="mt-3 grid gap-2 md:grid-cols-2">
            {pendingPayoutDestinations.map(destination => (
              <button
                key={destination.id}
                type="button"
                onClick={() => void fetchDetail(destination.applicationId)}
                className="rounded-xl border border-emerald-200 bg-white p-3 text-left text-sm hover:bg-emerald-100"
              >
                <span className="font-black">{destination.businessName}</span>
                <span className="mt-1 block text-xs text-slate-600">
                  {destination.method === 'mpesa' ? 'M-Pesa' : 'Bank'} · ends {destination.accountLastFour} · submitted {new Date(destination.submittedAt).toLocaleDateString('en-KE')}
                </span>
              </button>
            ))}
          </div>
        </Card>
      )}
      {payoutQueueError && <p role="status" className="mb-4 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">{payoutQueueError}</p>}

      <Card className="mb-6 flex flex-col gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-sm font-black uppercase tracking-wide text-slate-900">Application document uploads</h2>
          <p className="mt-1 max-w-3xl text-sm leading-6 text-slate-600">
            {documentDeferralAllowed
              ? 'Applicants may submit without required documents. When you issue a secure upload link, it expires after seven days; approval stays blocked until every required document is current and verified.'
              : 'Required documents must be uploaded before applicants can submit. You can turn on document deferral when a merchant needs more time.'}
          </p>
        </div>
        <Button
          type="button"
          variant={documentDeferralAllowed ? 'outline' : 'default'}
          disabled={documentPolicyLoading || savingDocumentPolicy}
          onClick={() => void updateDocumentPolicy(!documentDeferralAllowed)}
          className="shrink-0 rounded-xl"
          aria-pressed={documentDeferralAllowed}
        >
          {savingDocumentPolicy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
          {documentPolicyLoading ? 'Loading policy...' : documentDeferralAllowed ? 'Turn deferral off' : 'Allow document deferral'}
        </Button>
      </Card>

      <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[
          { label: 'New', value: count('submitted'), Icon: Clock3 },
          { label: 'In review', value: count('under_review'), Icon: ShieldCheck },
          { label: 'Needs information', value: count('information_requested'), Icon: AlertCircle },
          { label: 'Approved', value: count('approved'), Icon: CheckCircle2 }
        ].map(({ label, value, Icon }) => (
          <Card key={label} className="rounded-2xl border-0 p-4 shadow-sm sm:p-5">
            <p className="flex items-center gap-2 text-xs font-bold uppercase text-slate-500">
              <Icon size={15} /> {label}
            </p>
            <p className="mt-2 text-3xl font-black text-slate-900">{value}</p>
          </Card>
        ))}
      </div>

      {error && <div role="alert" className="mb-4 rounded-xl bg-rose-50 p-4 text-sm font-semibold text-rose-700">{error}</div>}
      {message && <div role="status" className="mb-4 rounded-xl bg-emerald-50 p-4 text-sm font-semibold text-emerald-700">{message}</div>}
      {vendorWorkspaceUrl && (
        <div className="mb-4 rounded-xl border border-sky-200 bg-sky-50 p-4 text-sm font-semibold text-sky-900">
          Vendor workspace link:{' '}
          <a href={vendorWorkspaceUrl} className="break-all underline" target="_blank" rel="noreferrer">{vendorWorkspaceUrl}</a>
        </div>
      )}
      {documentPreview && <PrivateDocumentPreview {...documentPreview} onClose={() => setDocumentPreview(null)} />}

      <details className="mb-6 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm" onToggle={event => { if (event.currentTarget.open && !requirements.length) void fetchRequirements(); }}>
        <summary className="cursor-pointer font-black uppercase text-slate-800">Configure document checklist by business type and county</summary>
        <div className="mt-5 space-y-5">
          <form onSubmit={addRequirement} className="grid gap-2 rounded-xl bg-slate-50 p-4 md:grid-cols-3">
            <select value={newRequirement.businessType} onChange={event => setNewRequirement(current => ({ ...current, businessType: event.target.value }))} className="h-10 rounded-lg border border-slate-200 bg-white px-3 text-sm">
              <option value="*">All business types</option>
              {merchantBusinessTypes.map(type => <option key={type} value={type}>{labels[type]}</option>)}
            </select>
            <Input value={newRequirement.county} onChange={event => setNewRequirement(current => ({ ...current, county: event.target.value }))} maxLength={100} placeholder="County name or *" className="h-10 rounded-lg" />
            <select value={newRequirement.documentType} onChange={event => setNewRequirement(current => ({ ...current, documentType: event.target.value }))} className="h-10 rounded-lg border border-slate-200 bg-white px-3 text-sm">
              {['business_registration', 'county_license', 'food_hygiene', 'tax_document', 'premises_document', 'other_permit'].map(type => <option key={type} value={type}>{labels[type]}</option>)}
            </select>
            <Input value={newRequirement.label} onChange={event => setNewRequirement(current => ({ ...current, label: event.target.value }))} maxLength={120} placeholder="Checklist label" className="h-10 rounded-lg md:col-span-2" />
            <div className="flex flex-wrap items-center gap-4 text-xs font-semibold">
              <label className="flex items-center gap-2"><input type="checkbox" checked={newRequirement.required} onChange={event => setNewRequirement(current => ({ ...current, required: event.target.checked }))} /> Required</label>
              <label className="flex items-center gap-2"><input type="checkbox" checked={newRequirement.active} onChange={event => setNewRequirement(current => ({ ...current, active: event.target.checked }))} /> Active</label>
              <Button className="ml-auto h-10 rounded-lg">Add rule</Button>
            </div>
          </form>
          {requirementsLoading && <p className="text-sm text-slate-500">Loading configured requirements...</p>}
          <div className="space-y-2">
            {requirements.map(requirement => (
              <div key={requirement.id} className="grid items-center gap-3 rounded-xl border border-slate-100 p-3 text-xs sm:grid-cols-[1fr_auto_auto]">
                <p className="font-bold text-slate-800">{requirement.label}<span className="ml-2 font-normal text-slate-500">{requirement.business_type === '*' ? 'All types' : labels[requirement.business_type]} · {requirement.county === '*' ? 'All counties' : requirement.county}</span></p>
                <label className="flex items-center gap-2"><input type="checkbox" checked={requirement.is_required} onChange={event => void updateRequirement(requirement, { is_required: event.target.checked })} /> Required</label>
                <label className="flex items-center gap-2"><input type="checkbox" checked={requirement.is_active} onChange={event => void updateRequirement(requirement, { is_active: event.target.checked })} /> Active</label>
              </div>
            ))}
            {!requirementsLoading && requirements.length === 0 && <p className="text-sm text-slate-500">No rules loaded yet.</p>}
          </div>
        </div>
      </details>

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(440px,1.15fr)]">
        <Card className="overflow-hidden rounded-2xl border-0 shadow-sm">
          <div className="flex flex-col gap-3 border-b border-slate-100 p-4 sm:flex-row">
            <Input value={search} onChange={event => setSearch(event.target.value)} placeholder="Search business, location, contact..." className="h-11 rounded-xl" />
            <select value={statusFilter} onChange={event => setStatusFilter(event.target.value)} className="h-11 rounded-xl border border-slate-200 bg-white px-3 text-sm font-semibold">
              <option value="">All statuses</option>
              {(['submitted', 'under_review', 'information_requested', 'approved', 'rejected', 'suspended', 'expired'] as MerchantApplicationStatus[]).map(status => (
                <option key={status} value={status}>{labels[status]}</option>
              ))}
            </select>
          </div>
          <div className="max-h-[70vh] overflow-y-auto divide-y divide-slate-100">
            {loading && <div className="p-8 text-center text-sm text-slate-500"><Loader2 size={20} className="mx-auto mb-2 animate-spin" />Loading applications</div>}
            {!loading && filteredApplications.length === 0 && <p className="p-8 text-center text-sm text-slate-500">No merchant applications found.</p>}
            {filteredApplications.map(application => (
              <div key={application.id} className={`flex items-center gap-3 p-4 transition hover:bg-slate-50 ${selectedId === application.id ? 'bg-primary/5' : ''}`}>
                <button onClick={() => void fetchDetail(application.id)} className="min-w-0 flex-1 text-left">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="truncate font-black text-slate-900">{application.business_name}</p>
                      <p className="mt-1 text-xs text-slate-500">{labels[application.business_type]} · {application.town}, {application.county}</p>
                      <p className="mt-1 truncate text-xs text-slate-500">{application.email}</p>
                    </div>
                    <span className={`shrink-0 rounded-full px-2.5 py-1 text-[10px] font-black uppercase ${statusClass(application.status)}`}>{labels[application.status]}</span>
                  </div>
                  <p className="mt-3 text-[10px] font-semibold uppercase tracking-wide text-slate-400">Submitted {new Date(application.submitted_at).toLocaleDateString()}</p>
                  {application.documents_deferred && <span className="mt-2 inline-flex rounded-full bg-amber-100 px-2.5 py-1 text-[9px] font-black uppercase text-amber-900">Documents pending</span>}
                </button>
                <Link
                  href={`/lord/merchants/${encodeURIComponent(application.id)}`}
                  aria-label={`Open read-only store for ${application.business_name}`}
                  className="shrink-0 rounded-lg border border-slate-200 px-3 py-2 text-[10px] font-black uppercase text-slate-700 hover:border-primary hover:text-primary"
                >
                  View store
                </Link>
              </div>
            ))}
          </div>
          {!loading && applications.length < totalApplicationCount && (
            <div className="border-t border-slate-100 p-4 text-center">
              <p className="mb-3 text-xs text-slate-500">Showing {applications.length} of {totalApplicationCount} applications.</p>
              <Button variant="outline" onClick={() => void fetchApplications(true)} disabled={loadingMoreApplications} className="rounded-xl">
                {loadingMoreApplications && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                {loadingMoreApplications ? 'Loading...' : 'Load older applications'}
              </Button>
            </div>
          )}
        </Card>

        <Card className="min-h-[500px] rounded-2xl border-0 p-5 shadow-sm sm:p-7">
          {!selectedId && <div className="flex h-full min-h-[440px] flex-col items-center justify-center text-center text-slate-400"><Store size={40} /><p className="mt-3 font-bold">Select an application to review</p></div>}
          {detailLoading && <div className="flex min-h-[440px] items-center justify-center"><Loader2 className="animate-spin text-primary" /></div>}
          {!detailLoading && selected && (
            <div className="space-y-7">
              <section className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="text-xs font-black uppercase tracking-widest text-primary">{selected.merchant_code || 'Application pending approval'}</p>
                  <h2 className="mt-1 text-2xl font-black text-slate-900">{selected.business_name}</h2>
                  {selected.trading_name && <p className="text-sm text-slate-500">Trading as {selected.trading_name}</p>}
                </div>
                <span className={`rounded-full px-3 py-1.5 text-xs font-black uppercase ${statusClass(selected.status)}`}>{labels[selected.status]}</span>
              </section>

              <section className="grid gap-3 rounded-2xl bg-slate-50 p-4 text-sm sm:grid-cols-2">
                <p><span className="font-bold text-slate-500">Type:</span> {labels[selected.business_type]}</p>
                <p><span className="font-bold text-slate-500">Responsible:</span> {selected.owner_name} ({selected.owner_role})</p>
                <p><span className="font-bold text-slate-500">Email:</span> {selected.email}</p>
                <p><span className="font-bold text-slate-500">Phone:</span> {selected.phone}</p>
                <p><span className="font-bold text-slate-500">Location:</span> {selected.address}, {selected.town}, {selected.county}</p>
                <p><span className="font-bold text-slate-500">Areas:</span> {(selected.operating_areas || []).join(', ') || 'Not provided'}</p>
                {selected.cuisine_or_category && <p><span className="font-bold text-slate-500">Category:</span> {selected.cuisine_or_category}</p>}
                {selected.preparation_capacity && <p><span className="font-bold text-slate-500">Daily capacity:</span> {selected.preparation_capacity}</p>}
                {selected.delivery_radius_km && <p><span className="font-bold text-slate-500">Delivery radius:</span> {selected.delivery_radius_km} km</p>}
                <p><span className="font-bold text-slate-500">Collection:</span> {selected.collection_available ? 'Available' : 'Not listed'}</p>
              </section>

              {['submitted', 'under_review', 'information_requested'].includes(selected.status) && (
                <section className="rounded-2xl border border-sky-200 bg-sky-50 p-4">
                  <h3 className="text-sm font-black uppercase tracking-wide text-slate-900">How to review and approve</h3>
                  <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm leading-6 text-slate-700">
                    <li>Review the business/contact details and each item in the compliance checklist.</li>
                    <li>Open documents using the secure view link and confirm they are genuine, current, and match the business.</li>
                    {isSelectedAlcoholRetailer && <li>Complete all six alcohol verification checks below after independently confirming the evidence.</li>}
                    <li>If anything is missing or unclear, request a secure upload link and use <strong>Request information</strong> with a specific note. Approval stays blocked until required evidence is complete.</li>
                    <li>When every gate is green, choose <strong>Approve</strong>. The server records approval and issues a merchant code. The vendor workspace link is emailed to the application address if delivery is configured and succeeds; the merchant still signs in through the protected account flow.</li>
                  </ol>
                  <p className="mt-3 text-xs leading-5 text-slate-600">Approval does not itself switch order availability on, verify a payout destination, set missing pickup coordinates, or issue a payout. Those remain separate operations.</p>
                </section>
              )}

              {isSelectedAlcoholRetailer && ['submitted', 'under_review', 'information_requested'].includes(selected.status) && (
                <section className="rounded-2xl border border-amber-300 bg-amber-50 p-4">
                  <h3 className="text-sm font-black uppercase tracking-wide text-amber-950">Alcohol retailer: six required manual checks</h3>
                  <p className="mt-2 text-sm leading-6 text-amber-900">
                    The application contains merchant declarations, not verification. Only check an item after independently examining its evidence. All six and all required current documents are mandatory before approval.
                  </p>
                  <div className="mt-4 space-y-3">
                    {alcoholManualChecks.map(check => {
                      const saved = selected.alcohol_onboarding?.manualReview?.[check.key] === true;
                      const checked = selectedAlcoholChecks[check.key] ?? saved;
                      return (
                        <label key={check.key} className="flex items-start gap-3 rounded-xl border border-amber-200 bg-white p-3">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={event => setAlcoholChecksByApplication(current => ({
                              ...current,
                              [selected.id]: { ...current[selected.id], [check.key]: event.target.checked }
                            }))}
                            className="mt-1 h-4 w-4 accent-amber-700"
                          />
                          <span>
                            <span className="block text-sm font-bold text-slate-900">{check.label}</span>
                            <span className="mt-1 block text-xs leading-5 text-slate-600">{check.detail}</span>
                          </span>
                        </label>
                      );
                    })}
                  </div>
                </section>
              )}

              <section className="rounded-2xl border border-sky-200 bg-sky-50 p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-black uppercase tracking-wide text-slate-900">Goods and prices offered</h3>
                    <p className="mt-1 text-xs leading-5 text-slate-600">These are the merchant&apos;s submitted per-unit offer prices, not a confirmed or issued payout.</p>
                  </div>
                  <Link href="/lord/finance" className="inline-flex items-center gap-2 rounded-lg border border-sky-200 bg-white px-3 py-2 text-xs font-black text-sky-800 hover:bg-sky-100">
                    <CreditCard size={14} /> Open payments ledger <ArrowUpRight size={14} />
                  </Link>
                </div>
                {selected.offered_goods_pricing?.length ? (
                  <div className="mt-4 overflow-x-auto rounded-xl border border-sky-100 bg-white">
                    <table className="w-full min-w-[420px] text-left text-sm">
                      <thead className="bg-slate-50 text-xs uppercase text-slate-500">
                        <tr>
                          <th className="px-4 py-3 font-bold">Product</th>
                          <th className="px-4 py-3 text-right font-bold">Offered unit price</th>
                        </tr>
                      </thead>
                      <tbody>
                        {selected.offered_goods_pricing.map((offer, index) => (
                          <tr key={`${offer.product_id}-${index}`} className="border-t border-slate-100">
                            <td className="px-4 py-3 font-semibold text-slate-800">{offer.product_name}</td>
                            <td className="px-4 py-3 text-right font-black text-slate-900">
                              {offer.currency || 'KES'} {Number(offer.price).toLocaleString('en-KE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <p className="mt-3 rounded-xl border border-sky-100 bg-white p-3 text-sm text-slate-600">No product offer prices were included with this application.</p>
                )}
                <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs leading-5 text-amber-900">
                  Record a settlement only after the relevant orders are fulfilled, quantities are validated, and the merchant&apos;s payout destination is verified. Approval alone does not create a payable.
                </div>
              </section>

              <section className="rounded-2xl border border-slate-200 bg-white p-4">
                <h3 className="text-sm font-black uppercase tracking-wide text-slate-800">Application-declared M-Pesa till (unverified)</h3>
                {selected.alcohol_onboarding?.mpesaTill ? (
                  <div className="mt-3 grid gap-2 text-sm sm:grid-cols-2">
                    <p><span className="font-bold text-slate-500">M-Pesa till:</span> {selected.alcohol_onboarding.mpesaTill}</p>
                    <p><span className="font-bold text-slate-500">Registered name:</span> {selected.alcohol_onboarding.mpesaRegisteredName || 'Not provided'}</p>
                    <p className="font-bold text-amber-700 sm:col-span-2">Submitted details are unverified. Confirm the destination before any payment.</p>
                  </div>
                ) : (
                  <p className="mt-2 text-sm text-slate-600">No payout destination was collected with this application. Verify payment details through the approved merchant process before settlement.</p>
                )}
              </section>

              {selected.status === 'approved' && (
                <section className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <h3 className="text-sm font-black uppercase tracking-wide text-emerald-950">Merchant payout destination</h3>
                      <p className="mt-1 text-xs leading-5 text-emerald-900">Private account details are available only to admins with payout permission. Verify the destination independently before approving it.</p>
                    </div>
                    {adminPayoutDestination && (
                      <span className={`rounded-full px-3 py-1 text-xs font-black ${
                        adminPayoutDestination.status === 'verified'
                          ? 'bg-emerald-200 text-emerald-950'
                          : adminPayoutDestination.status === 'rejected'
                            ? 'bg-rose-100 text-rose-900'
                            : 'bg-amber-100 text-amber-950'
                      }`}>
                        {adminPayoutDestination.status === 'verified'
                          ? 'Destination verified'
                          : adminPayoutDestination.status === 'rejected'
                            ? 'Correction requested'
                            : 'Pending review'}
                      </span>
                    )}
                  </div>
                  {payoutDestinationError && (
                    <p role="alert" className="mt-3 rounded-lg border border-rose-200 bg-white p-3 text-sm text-rose-800">{payoutDestinationError}</p>
                  )}
                  {adminPayoutDestination ? (
                    <div className="mt-4 space-y-3 rounded-xl border border-emerald-100 bg-white p-4">
                      <dl className="grid gap-3 text-sm sm:grid-cols-2">
                        <div><dt className="text-xs font-semibold text-slate-500">Method</dt><dd className="mt-1 font-bold">{adminPayoutDestination.method === 'mpesa' ? 'M-Pesa wallet' : 'Bank transfer'}</dd></div>
                        <div><dt className="text-xs font-semibold text-slate-500">Recipient / account holder</dt><dd className="mt-1 font-bold">{adminPayoutDestination.payeeName}</dd></div>
                        {adminPayoutDestination.method === 'mpesa' ? (
                          <div><dt className="text-xs font-semibold text-slate-500">Wallet number</dt><dd className="mt-1 font-bold">{adminPayoutDestination.mpesaPhone}</dd></div>
                        ) : (
                          <>
                            <div><dt className="text-xs font-semibold text-slate-500">Bank</dt><dd className="mt-1 font-bold">{adminPayoutDestination.bankName}</dd></div>
                            <div><dt className="text-xs font-semibold text-slate-500">Branch</dt><dd className="mt-1 font-bold">{adminPayoutDestination.branchName || 'Not provided'}</dd></div>
                            <div><dt className="text-xs font-semibold text-slate-500">Account number</dt><dd className="mt-1 font-bold">{adminPayoutDestination.accountNumber}</dd></div>
                          </>
                        )}
                        <div><dt className="text-xs font-semibold text-slate-500">Submitted</dt><dd className="mt-1 font-bold">{new Date(adminPayoutDestination.submittedAt).toLocaleString('en-KE', { timeZone: 'Africa/Nairobi' })}</dd></div>
                        {adminPayoutDestination.reviewedBy && <div><dt className="text-xs font-semibold text-slate-500">Reviewed by</dt><dd className="mt-1 font-bold">{adminPayoutDestination.reviewedBy}</dd></div>}
                      </dl>
                      {adminPayoutDestination.reviewNote && <p className="rounded-lg bg-rose-50 p-3 text-sm text-rose-900">Finance note: {adminPayoutDestination.reviewNote}</p>}
                      {adminPayoutDestination.status === 'pending_review' && (
                        <>
                          <label className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs leading-5 text-amber-950">
                            <input
                              type="checkbox"
                              checked={confirmedPayoutVerification}
                              onChange={event => setConfirmedPayoutVerification(event.target.checked)}
                              className="mt-1"
                            />
                            <span>I independently confirmed that the named recipient and destination belong to this approved merchant using a trusted verification process.</span>
                          </label>
                          <div className="flex flex-wrap gap-2">
                            <Button
                              type="button"
                              disabled={payoutDestinationWorking || !confirmedPayoutVerification}
                              onClick={() => void reviewPayoutDestination('verified')}
                              className="rounded-xl"
                            >
                              {payoutDestinationWorking && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                              Verify destination
                            </Button>
                            <Button
                              type="button"
                              disabled={payoutDestinationWorking}
                              onClick={() => void reviewPayoutDestination('rejected')}
                              variant="outline"
                              className="rounded-xl text-rose-700"
                            >
                              Request correction
                            </Button>
                          </div>
                        </>
                      )}
                    </div>
                  ) : !payoutDestinationError ? (
                    <p className="mt-3 rounded-xl border border-emerald-100 bg-white p-3 text-sm text-slate-600">The merchant has not submitted a payout destination for this approved location.</p>
                  ) : null}
                  <p className="mt-3 text-xs leading-5 text-slate-600">Verification confirms the saved destination only. It does not create a payable, authorize a transfer, or confirm that funds were sent.</p>
                </section>
              )}

              {(selected.documents_deferred || missingRequiredDocs(selected).length > 0) && ['submitted', 'under_review', 'information_requested'].includes(selected.status) && (
                <section className="rounded-xl border border-amber-200 bg-amber-50 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <p className="text-xs leading-5 text-amber-900">{selected.documents_deferred ? 'This application was submitted while document deferral was enabled.' : 'Required documents are missing or expired.'} It cannot be approved until required documents are uploaded and verified.{selected.documents_due_at ? ` Current upload deadline: ${new Date(selected.documents_due_at).toLocaleString()}.` : ''}</p>
                    <Button type="button" onClick={() => void requestMissingDocuments()} disabled={requestingDocumentLink} className="rounded-xl">
                      {requestingDocumentLink ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <FileText className="mr-2 h-4 w-4" />}
                      {requestingDocumentLink ? 'Preparing secure link...' : 'Request missing documents'}
                    </Button>
                  </div>
                  {documentUploadUrl && (
                    <div className="mt-3 rounded-xl border border-emerald-200 bg-emerald-50 p-3">
                      <p className="text-xs font-bold text-emerald-900">Secure upload link</p>
                      <div className="mt-2 flex flex-col gap-2 sm:flex-row">
                        <input readOnly value={documentUploadUrl} aria-label="Secure merchant document upload link" className="min-w-0 flex-1 rounded-lg border border-emerald-200 bg-white px-3 py-2 text-xs" />
                        <Button type="button" variant="outline" className="rounded-lg" onClick={() => {
                          void navigator.clipboard.writeText(documentUploadUrl).then(() => setMessage('Secure document upload link copied.')).catch(copyError => {
                            console.error('[MerchantOnboarding] Could not copy secure upload link:', copyError);
                            setError('Could not copy the link. Select and copy it manually.');
                          });
                        }}>Copy link</Button>
                      </div>
                    </div>
                  )}
                </section>
              )}

              <section>
                <h3 className="mb-3 text-sm font-black uppercase tracking-wide text-slate-800">Compliance checklist</h3>
                <div className="space-y-2">
                  {requiredDocs(selected).map(type => {
                    const document = selected.documents?.find(item => item.type === type);
                    return (
                      <div key={type} className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 p-3">
                        <span className="flex items-center gap-2 text-sm font-semibold"><FileText size={16} /> {labels[type]}</span>
                        {document ? (
                          <button onClick={() => void openDocument(document)} className="text-xs font-black text-primary underline">View image / document</button>
                        ) : <span className="text-xs font-black text-rose-600">Missing</span>}
                      </div>
                    );
                  })}
                  {(selected.documents || []).filter(document => !requiredDocs(selected).includes(document.type)).map(document => (
                    <div key={document.id} className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 p-3">
                      <span className="flex items-center gap-2 text-sm font-semibold"><FileText size={16} /> {labels[document.type] || document.type}</span>
                      <div className="flex items-center gap-3">
                        {document.expiresAt && <span className="text-[10px] text-slate-500">Expires {document.expiresAt}</span>}
                        <button onClick={() => void openDocument(document)} className="text-xs font-black text-primary underline">View image / document</button>
                      </div>
                    </div>
                  ))}
                </div>
              </section>

              {selected.review_note && <div className="rounded-xl bg-amber-50 p-4 text-sm text-amber-900"><strong>Latest review note:</strong> {selected.review_note}</div>}

              {selected.status === 'approved' && (
                <section className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4">
                  <h3 className="text-sm font-black uppercase tracking-wide text-emerald-950">What approval did</h3>
                  <ul className="mt-2 list-disc space-y-1 pl-5 text-sm leading-6 text-emerald-900">
                    <li>Assigned merchant code: <strong>{selected.merchant_code || 'See application record'}</strong>.</li>
                    <li>Saved the approved status and sent the protected vendor workspace link to the application email when email delivery succeeded. The merchant must still sign in through the protected account flow.</li>
                    <li>Approval does not create a payout or verify submitted till details.</li>
                    <li>Approval does not switch order-taking on or set a dispatch pickup location; confirm those separately in the merchant store after approval.</li>
                  </ul>
                  {vendorWorkspaceUrl && <p className="mt-3 break-all text-sm font-semibold text-emerald-900">Vendor workspace: <a className="underline" href={vendorWorkspaceUrl} target="_blank" rel="noreferrer">{vendorWorkspaceUrl}</a></p>}
                </section>
              )}

              <section className="border-t border-slate-100 pt-5">
                <label className="mb-2 block text-xs font-black uppercase tracking-wide text-slate-600">Review note</label>
                <textarea value={note} onChange={event => setNote(event.target.value)} maxLength={2000} rows={3} placeholder="Required for information requests, rejection, and suspension. For an information request, name each missing document or answer needed." className="w-full resize-y rounded-xl border border-slate-200 p-3 text-sm outline-none focus:border-primary" />
                {['submitted', 'under_review', 'information_requested'].includes(selected.status) && !canApproveSelected && (
                  <p className="mb-3 rounded-lg bg-amber-50 p-3 text-xs font-semibold leading-5 text-amber-900">
                    Approval is locked: {missingSelectedDocuments.length > 0
                      ? `upload and verify ${missingSelectedDocuments.map(type => labels[type] || type).join(', ')}${isSelectedAlcoholRetailer && !alcoholChecksComplete ? '; also complete all six alcohol checks' : ''}.`
                      : 'complete all six alcohol verification checks.'}
                  </p>
                )}
                <div className="mt-3 flex flex-wrap gap-2">
                  {selected.status === 'submitted' && (
                    <Button disabled={working} onClick={() => void changeStatus('under_review')} variant="outline" className="rounded-xl">Start review</Button>
                  )}
                  {['submitted', 'under_review'].includes(selected.status) && (
                    <>
                      <Button disabled={working} onClick={() => void changeStatus('information_requested')} variant="outline" className="rounded-xl">Request information</Button>
                      <Button disabled={working} onClick={() => void changeStatus('rejected')} variant="outline" className="rounded-xl text-rose-700"><XCircle size={15} className="mr-1" /> Reject</Button>
                      <Button disabled={working || !canApproveSelected} onClick={() => void changeStatus('approved')} className="rounded-xl"><ShieldCheck size={15} className="mr-1" /> Approve</Button>
                    </>
                  )}
                  {selected.status === 'information_requested' && (
                    <>
                      <Button disabled={working} onClick={() => void changeStatus('under_review')} variant="outline" className="rounded-xl">Resume review</Button>
                      <Button disabled={working || !canApproveSelected} onClick={() => void changeStatus('approved')} className="rounded-xl"><ShieldCheck size={15} className="mr-1" /> Approve</Button>
                    </>
                  )}
                  {selected.status === 'approved' && <Button disabled={working} onClick={() => void changeStatus('suspended')} variant="outline" className="rounded-xl text-rose-700">Suspend merchant</Button>}
                          {selected.status === 'approved' && selected.documents?.some(document => document.expiresAt && document.expiresAt < new Date().toISOString().slice(0, 10)) && (
                            <Button disabled={working} onClick={() => void changeStatus('expired')} variant="outline" className="rounded-xl text-rose-700">Mark compliance expired</Button>
                          )}
                  {selected.status === 'suspended' && <Button disabled={working} onClick={() => void changeStatus('approved')} className="rounded-xl">Reinstate</Button>}
                  {working && <Loader2 size={18} className="animate-spin self-center text-primary" />}
                </div>
              </section>

              <section className="border-t border-slate-100 pt-5">
                <h3 className="mb-3 text-sm font-black uppercase tracking-wide text-slate-800">Audit history</h3>
                <div className="max-h-48 space-y-2 overflow-y-auto">
                  {events.map(event => (
                    <div key={event.id} className="flex justify-between gap-3 text-xs">
                      <span className="font-semibold text-slate-700">{labels[event.event_type] || event.event_type} · {event.actor}</span>
                      <time className="shrink-0 text-slate-400">{new Date(event.created_at).toLocaleString()}</time>
                    </div>
                  ))}
                  {!events.length && <p className="text-xs text-slate-500">No audit events recorded.</p>}
                </div>
              </section>
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}
