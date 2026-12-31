import type { Assistant } from '@/lib/site-assistants';
import { assistantSample, generalSample } from '@/lib/site-assistant-stories';
import { liveNetworks } from '@/lib/site-claims';
import { pricingStatus } from '@/lib/site-pricing';
import { StoryExamplePanel } from './story-example-panel';
import { StoryPromptLibrary } from './story-example-prompts';

type StoryProps = { assistant?: Assistant };

export function StoryExample({ assistant }: StoryProps) {
  return <StoryExamplePanel sample={assistantSample(assistant?.id) ?? generalSample} assistant={assistant && { id: assistant.id, name: assistant.name }} networks={liveNetworks()} paidAvailable={pricingStatus() === 'open'} />;
}

export function StoryPrompts({ assistant }: StoryProps) {
  return <StoryPromptLibrary assistant={assistant && { id: assistant.id, name: assistant.name }} networks={liveNetworks()} paidAvailable={pricingStatus() === 'open'} />;
}
