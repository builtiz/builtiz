import { newTokenKey } from './networks/secrets.js';

// Prints a key for TOKEN_KEYS. Put it first in the list; keep the older keys after it until nothing is stored under them.
console.log(newTokenKey());
