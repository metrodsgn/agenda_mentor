import BookingApp from '@/components/booking-app';
import { Suspense } from 'react';

export default function AdminPage() {
  return <Suspense fallback={<main className="min-h-screen" />}><BookingApp /></Suspense>;
}
