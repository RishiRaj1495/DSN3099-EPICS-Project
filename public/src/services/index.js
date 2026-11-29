// Pick the data backend from config.js. Views only ever import `api` from here.
import CONFIG from '../../config.js';
import local from './local.js';
import rest from './rest.js';

export const api = CONFIG.BACKEND === 'rest' ? rest : local;
