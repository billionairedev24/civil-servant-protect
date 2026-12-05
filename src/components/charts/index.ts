/**
 * Charts for the consoles — dependency-free SVG, every value from an API call
 * the signed-in role is allowed to make. Each component owns its own data and
 * its own role gate: mount it and it renders for the roles that may see it,
 * renders nothing (and fires no query) for the roles that may not.
 */
export { BatchStatusChart } from './BatchStatusChart'
export { BenefitCasesByStatusChart } from './BenefitCasesByStatusChart'
export { ChartCard } from './ChartCard'
export { ExceptionsByKindChart } from './ExceptionsByKindChart'
export { MdaComparisonChart } from './MdaComparisonChart'
export { MonthlyContributionsChart } from './MonthlyContributionsChart'
