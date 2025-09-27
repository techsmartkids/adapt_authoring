## Architecture Overview

### Core Application Structure
- **Plugin Architecture**: Located in `plugins/` with types: auth

### Key Service Modules (lib/)
All core services follow the pattern: `MODNAME`, `WAITFOR` constants and event-driven preloading:

```javascript
// Standard module pattern
var MODNAME = 'servicename';
var WAITFOR = 'dependency'; // Module to wait for before loading
```

**Critical Services**:
- `auth.js` - Passport.js wrapper for authentication strategies

## Critical Integration Points

### Authentication Flow
Passport.js strategies loaded from `plugins/auth/` directory. Default: local authentication with bcrypt hashing.

