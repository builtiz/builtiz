import { redirect } from 'next/navigation';

/** The list of drafts is the Write screen itself, so its own address leads there. */
export default function Drafts() {
  redirect('/');
}
