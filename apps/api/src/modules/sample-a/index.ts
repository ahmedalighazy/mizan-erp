// Public barrel. This is the ONLY file another module may import from
// sample-a; everything else (db/schema.ts, sample-a.service.ts internals) is
// private, enforced by eslint-plugin-mizan-boundaries.
export { SampleAModule } from './sample-a.module';
export { SampleAService } from './sample-a.service';
