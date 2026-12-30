import posthog from 'posthog-js';
import { isAllowed } from '@/lib/consentService';

const projectToken = process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN
  || process.env.NEXT_PUBLIC_POSTHOG_KEY;
let initialized = false;

function initializePostHog() {
  if (typeof window === 'undefined' || !projectToken) return false;
  if (!initialized) {
    posthog.init(projectToken, {
      api_host: process.env.NEXT_PUBLIC_POSTHOG_HOST || 'https://us.i.posthog.com',
      defaults: '2026-01-30',
      autocapture: false,
      capture_pageview: false,
      capture_pageleave: true,
      disable_session_recording: true,
      session_recording: {
        maskAllInputs: true,
        maskTextSelector: '.ph-no-capture, [data-private], [data-sensitive]'
      }
    });
    initialized = true;
  }
  return true;
}

export function enablePostHogAnalytics() {
  if (!isAllowed('analytics') || !initializePostHog()) return false;
  posthog.opt_in_capturing();
  return true;
}

export function disablePostHogAnalytics() {
  if (!initialized) return;
  posthog.stopSessionRecording();
  posthog.opt_out_capturing();
}

export function capturePostHogEvent(eventName: string, properties: Record<string, unknown>) {
  if (!isAllowed('analytics') || !initializePostHog()) return false;
  posthog.opt_in_capturing();
  posthog.capture(eventName, properties);
  return true;
}
