import { NotReady } from '../../components/not-ready';

export const metadata = { title: 'This week' };

export default function Week() {
  return <NotReady title="This week">Here you will see the posts of your week.</NotReady>;
}
