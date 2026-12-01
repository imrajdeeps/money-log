import { createFileRoute, redirect } from '@tanstack/react-router';
import { cleanSection } from '../features/settings/index.ts';

// One part of Settings on a page of its own (/settings/password). A part that does not exist goes back to the list.
export const Route = createFileRoute('/settings/$part')({
  // the open card of the Cards part (?card=<id>)
  validateSearch: (search: Record<string, unknown>): { card?: string } => (typeof search.card === 'string' && /^[0-9a-f-]{36}$/i.test(search.card) ? { card: search.card.toLowerCase() } : {}),
  beforeLoad: ({ params }) => {
    if (params.part === 'notifications') throw redirect({ to: '/notifications', replace: true }); // the choices sit on the Notifications page now
    if (!cleanSection(params.part)) throw redirect({ to: '/settings', replace: true });
  },
});
