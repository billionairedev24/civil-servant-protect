/**
 * Charts for the consoles — dependency-free SVG, every value from an API call
 * the signed-in role is allowed to make. Each component owns its own data and
 * its own role gate: mount it and it renders for the roles that may see it,
 * renders nothing (and fires no query) for the roles that may not.
 *
 * The console-curation worker owns wiring these into the screens; the exact
 * wiring points are in each component's doc comment.
 */
export { BatchStatusChart } from './BatchStatusChart'
export { BenefitCasesByStatusChart } from './BenefitCasesByStatusChart'
export { ChartCard } from './ChartCard'
export { ExceptionsByKindChart } from './ExceptionsByKindChart'
export { MonthlyContributionsChart } from './MonthlyContributionsChart'
