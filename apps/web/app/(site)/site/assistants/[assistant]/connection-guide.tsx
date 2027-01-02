import { byAssistantName } from '@/lib/assistant-search';
import { shownAssistants, type Assistant } from '@/lib/site-assistants';
import { AssistantStory } from '../assistant-story';

type GuideProps = { assistant: Assistant; address: string; appUrl: string | undefined | null };

export function ConnectionGuide(props: GuideProps) {
  return <AssistantStory {...props} shown={shownAssistants().sort(byAssistantName)} />;
}
