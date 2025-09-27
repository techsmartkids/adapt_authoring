# Adapt Authoring Tool - AI Copilot Instructions

## Project Overview
The Adapt Authoring Tool is a Node.js web application for creating responsive HTML5 e-learning courses using the Adapt Framework. It provides a web-based authoring interface backed by Express.js, MongoDB via Mongoose, and a sophisticated plugin architecture.

## Architecture Overview

### Core Application Structure
- **Entry Points**: `server.js` → `lib/application.js` (the main `Origin` class)
- **Module System**: Event-driven preload system with dependency management via `WAITFOR` constants
- **Database Layer**: Abstract database interface in `lib/database.js` with Mongoose implementation in `lib/dml/mongoose/`
- **Plugin Architecture**: Located in `plugins/` with types: content, auth, filestorage, output

### Key Service Modules (lib/)
All core services follow the pattern: `MODNAME`, `WAITFOR` constants and event-driven preloading:

```javascript
// Standard module pattern
var MODNAME = 'servicename';
var WAITFOR = 'dependency'; // Module to wait for before loading
```

**Critical Services**:
- `application.js` - Main Origin class, Express app setup, module orchestration
- `database.js` - Database abstraction layer with connection management
- `pluginmanager.js` - Plugin discovery, loading, and lifecycle management
- `contentmanager.js` - Content type management and CRUD operations
- `auth.js` - Passport.js wrapper for authentication strategies
- `usermanager.js`, `tenantmanager.js` - User and multi-tenancy management

### Database Architecture
- **Primary DB**: Mongoose ODM with schema definitions in `lib/dml/schema/`
- **Connection Pattern**: Multi-tenant support with master/slave database connections
- **Model Access**: Use `app.db.create/retrieve/update/destroy()` methods, NOT direct Mongoose calls
- **Schema Loading**: Automatic schema loading from filesystem during database initialization

```javascript
// Correct database usage pattern
database.getDatabase(function (err, db) {
  db.retrieve('course', { _id: courseId }, callback);
});
```

## Plugin System Deep Dive

### Plugin Structure
Plugins inherit from base classes and follow strict conventions:

```javascript
// Content plugins extend ContentPlugin
function Component() {
  this.bowerConfig = { type: 'componenttype', keywords: 'adapt-component' };
}
util.inherits(Component, BowerPlugin);

// Must implement these methods
Component.prototype.getModelName = function() { return 'component'; };
Component.prototype.getPluginType = function() { return 'content'; };
```

### Plugin Loading Sequence
1. Plugin discovery in `plugins/` directory
2. Dependency resolution via bower.json
3. Database model registration
4. API endpoint auto-generation via REST module

### Content Plugin Types
- **Content Types**: course, contentobject, article, block, component
- **Asset Management**: courseasset, theme, menu, extension
- **Bower Integration**: Automatic dependency management for Adapt components

## Development Workflow

### Build System (Grunt)
```bash
# Development build
grunt build:dev    # Builds with source maps, no compression
grunt build:prod   # Production build with compression
grunt test         # Run mocha tests
```

**Build Pipeline**: RequireJS bundling → LESS compilation → Handlebars templates → Babel transpilation

### Database Migrations
Uses `migrate-mongo` for database versioning:
```bash
npm run create-migration -- migration-name
# Edit migration in migrations/ directory
# Migrations run automatically on application start
```

### Testing Patterns
- Unit tests in `test/` directory
- Test configuration via `test/testConfig.json`
- Database tests use the main database interface, not direct Mongoose

## Code Conventions

### Error Handling
Custom error constructors for each module:
```javascript
function UserRegistrationError(message) {
  this.name = 'UserRegistrationError';
  this.message = message || 'User registration error';
}
util.inherits(UserRegistrationError, Error);
```

### Module Exports Pattern
Most modules export object literals:
```javascript
exports = module.exports = {
  preload: function(app) { /* initialization */ },
  // ... other public methods
};
```

### Frontend Architecture
- **Client-side**: Backbone.js + RequireJS + Handlebars
- **Build Target**: `frontend/build/` (never edit directly)
- **Source**: `frontend/src/` with modular structure matching backend plugins

## Critical Integration Points

### Authentication Flow
Passport.js strategies loaded from `plugins/auth/` directory. Default: local authentication with bcrypt hashing.

### Asset Management
- File uploads via `assetmanager.js` using formidable
- Storage abstraction via `filestorage` plugins (default: local filesystem)
- Image processing with ffmpeg for video thumbnails

### Multi-tenancy
- Tenant isolation at database level
- Tenant-specific database connections
- User permissions scoped to tenants

## Common Debugging Approaches

1. **Module Loading Issues**: Check `WAITFOR` dependencies and preload events
2. **Database Connection**: Verify MongoDB connection string in `conf/config.json`
3. **Plugin Errors**: Check plugin bower.json and inheritance from correct base class
4. **Build Failures**: Ensure frontend source files exist before running Grunt tasks

## Configuration Management
- Main config: `conf/config.json` (git-ignored, use `conf/config.json.example`)
- Database migrations config: `conf/migrations.js`
- Default plugin options: Each plugin has `defaults.json`

When making changes, always consider the module dependency chain and the event-driven initialization sequence. The system is designed for extensibility, so follow the established plugin patterns rather than modifying core files.