import '@testing-library/jest-dom/vitest';
import 'fake-indexeddb/auto';
import { allowTestModel } from '@promptalong/providers';

// unit tests talk to the scripted test model, like the end-to-end builds
allowTestModel(true);
