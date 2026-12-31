import { NetworkIcon } from '@/components/site/network-icon';
import { liveNetworks } from '@/lib/site-claims';
import { estimatePosts, planFitLimits } from '@/lib/site-plan-fit';
import { PLANS } from '@/lib/site-prices';
import { PLAN_SCENARIOS } from '@/lib/site-plan-scenarios';
import { planColumns } from '@/lib/site-pricing';
import { H2_REFERENCE } from '@/components/site/site-pieces';
import { ScenarioLink } from './scenario-link';

/** Use the same accounts, posting counts and plan rules as the editable estimator. */
export function PricingScenarios({ paidAvailable }: { paidAvailable: boolean }) {
  const networks = liveNetworks();
  const columns = planColumns();
  const examples = PLAN_SCENARIOS.flatMap(scenario => {
    const { networkPair, updates, xLinkOrImagePosts } = scenario;
    const destinations = networkPair.map(network => networks.find(item => item.network === network));
    if (!destinations.every(destination => destination !== undefined)) return [];
    const estimate = estimatePosts(destinations.map(destination => ({ ...destination, accounts: 1 })), updates, xLinkOrImagePosts);
    const plan = columns.find(column => planFitLimits(column.name, PLANS[column.name], estimate).length === 0);
    return [{ scenario, destinations, estimate, plan }];
  });

  if (!examples.length) return null;
  return (
    <section aria-labelledby="plan-examples" className="mt-12 sm:mt-16">
      <h2 id="plan-examples" className={`scroll-mt-24 ${H2_REFERENCE}`}>A plan for your work</h2>
      <p className="mt-3 max-w-2xl text-lead text-ink-secondary">These fictional customers post at different rates. Each has one account on each selected network. Try the counts in the calculator and adapt them for your work.</p>
      <div className="mt-5 grid gap-4 lg:grid-cols-3">
        {examples.map(({ scenario, destinations, estimate, plan }) => (
          <article key={scenario.id} className="flex min-w-0 flex-col gap-4 rounded-3xl border border-input-edge/35 bg-[#f3f5ff] p-5 sm:p-6">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h3 className="text-step font-semibold">{scenario.name}</h3>
                <p className="mt-0.5 text-body text-ink-secondary">{scenario.role}</p>
              </div>
              <span className="rounded-full border border-input-edge/35 bg-white px-3 py-1.5 text-body font-semibold">{plan?.label ?? 'Check limits'}</span>
            </div>
            <div className="flex flex-wrap gap-2">
              {destinations.map(({ network, name }) => (
                <span key={network} className="flex items-center gap-2 rounded-full border border-input-edge/20 bg-white px-3 py-2 text-body font-semibold">
                  <NetworkIcon network={network} className="size-5 shrink-0" />{name}
                </span>
              ))}
            </div>
            <p className="text-body text-ink-secondary">{scenario.description}</p>
            <div className="grid flex-1 content-start gap-2 rounded-2xl bg-white p-4">
              <div className="flex flex-wrap items-baseline gap-x-2">
                <strong className="text-statement leading-none">{estimate.otherPosts + estimate.xPosts}</strong>
                <span className="text-body">posts a month</span>
              </div>
              <p className="text-body text-ink-secondary">{scenario.updates} updates × 2 accounts</p>
              {estimate.xPosts ? (
                <>
                  <p className="text-body text-ink-secondary">{estimate.otherPosts} outside X · {estimate.xPosts} on X</p>
                  <p className="text-body text-ink-secondary">{estimate.xLinkOrImagePosts} X posts contain links.</p>
                </>
              ) : null}
              <div className="border-t border-input-edge/25 pt-3">
                <p className="font-semibold">{plan ? `${plan.label} covers this example` : 'Check your plan limits'}</p>
                {plan?.name === 'free' && PLANS.free.postsPerMonth !== null ? (
                  <p className="mt-1 text-body text-ink-secondary">{PLANS.free.postsPerMonth - estimate.otherPosts} posts left this month on Free.</p>
                ) : null}
                {plan?.name === 'builder' && PLANS.free.postsPerMonth !== null ? (
                  <p className="mt-1 text-body text-ink-secondary">Free covers {PLANS.free.postsPerMonth} posts a month. Builder has no limit outside X.</p>
                ) : null}
                {plan?.name === 'pro' ? (
                  <p className="mt-1 text-body text-ink-secondary">Builder covers {PLANS.builder.xLinkPostsPerMonth} X posts with links or images. Pro covers {PLANS.pro.xLinkPostsPerMonth}.</p>
                ) : null}
              </div>
              {plan && plan.name !== 'free' && !paidAvailable ? <p className="text-body text-ink-secondary">This needs a paid plan, which is not available yet.</p> : null}
            </div>
            <ScenarioLink id={scenario.id} name={scenario.name} eligible={networks.map(({ network }) => network)} />
          </article>
        ))}
      </div>
      <p className="mt-4 text-body text-ink-secondary">Choosing an example fills the calculator with its counts. Your billing choice stays the same.</p>
    </section>
  );
}
