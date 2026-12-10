/**
 * Live Activity domain barrel — shift Live Activities over APNs
 * (docs/13-LIVE-ACTIVITIES.md). Write paths in other domains import
 * `syncShiftInBackground` straight from the service module, not this barrel,
 * to keep express routes out of their import graph.
 *
 * @module domains/liveActivity
 */
export { default as liveActivityRoutes } from './routes/liveActivityRoutes';
export {
  syncShift,
  syncShiftInBackground,
} from './services/shiftLiveActivityService';
