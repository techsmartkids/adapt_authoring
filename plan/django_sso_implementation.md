# Django SSO Integration Implementation Plan

## Strategy A: Token-Based Direct SSO (Recommended)

### 1. Django Configuration

#### JWT Token Generation
```python
# In your Django admin or views
import jwt
from datetime import datetime, timedelta
from django.conf import settings

def generate_adapt_sso_token(user):
    payload = {
        'email': user.email,
        'first_name': user.first_name,
        'last_name': user.last_name,
        'is_staff': user.is_staff,
        'exp': datetime.utcnow() + timedelta(minutes=15),  # 15 minute expiry
        'iat': datetime.utcnow(),
        'iss': 'django-platform'  # Issuer identifier
    }
    return jwt.encode(payload, settings.ADAPT_SSO_SECRET, algorithm='HS256')

# Admin interface link generation
def get_adapt_sso_url(user):
    token = generate_adapt_sso_token(user)
    return f"https://adapt-domain.com/sso-login?token={token}"
```

#### Django Admin Integration
```python
# admin.py
from django.contrib import admin
from django.utils.html import format_html
from django.urls import reverse

class CustomUserAdmin(admin.ModelAdmin):
    def adapt_login_link(self, obj):
        if obj.is_staff:
            url = get_adapt_sso_url(obj)
            return format_html('<a href="{}" target="_blank">Login to Adapt</a>', url)
        return "Not authorized"
    
    adapt_login_link.short_description = "Adapt Authoring"
    list_display = ['username', 'email', 'adapt_login_link']
```

### 2. Adapt Plugin Implementation

#### Plugin Structure
```
plugins/auth/django/
├── index.js          # Main plugin file
├── package.json      # Plugin metadata
├── README.md         # Documentation
└── defaults.json     # Configuration defaults
```

#### Plugin Files Content

**package.json**
```json
{
  "name": "adapt-auth-django",
  "version": "0.1.0",
  "description": "Django SSO authentication plugin for Adapt Authoring Tool",
  "main": "index.js",
  "keywords": ["adapt-auth", "django", "sso"],
  "dependencies": {
    "jsonwebtoken": "^8.5.1",
    "axios": "^0.24.0"
  }
}
```

**defaults.json**
```json
{
  "django_api_url": "http://localhost:8000/api",
  "jwt_secret": "your-shared-secret-key-here",
  "token_expiry_minutes": 15,
  "create_missing_users": true,
  "default_roles": ["CourseCreator"],
  "user_field_mapping": {
    "email": "email",
    "firstName": "first_name",
    "lastName": "last_name"
  }
}
```

**index.js**
```javascript
// Django SSO Authentication Plugin
var auth = require('../../../lib/auth');
var configuration = require('../../../lib/configuration');
var usermanager = require('../../../lib/usermanager');
var util = require('util');
var jwt = require('jsonwebtoken');
var axios = require('axios');
var passport = require('passport');
var logger = require('../../../lib/logger');

var PLUGIN_NAME = 'django';

function DjangoAuth() {
  // No Passport strategy needed for direct SSO, but we'll add one for credential verification
  this.type = PLUGIN_NAME;
}

util.inherits(DjangoAuth, auth.AuthPlugin);

DjangoAuth.prototype.init = function (app, next) {
  var self = this;
  
  // Get plugin configuration
  this.config = {
    djangoApiUrl: configuration.getConfig('auth_django_api_url') || 'http://localhost:8000/api',
    jwtSecret: configuration.getConfig('auth_django_jwt_secret'),
    tokenExpiry: configuration.getConfig('auth_django_token_expiry') || 15,
    createMissingUsers: configuration.getConfig('auth_django_create_users') !== false,
    defaultRoles: configuration.getConfig('auth_django_default_roles') || ['CourseCreator']
  };

  if (!this.config.jwtSecret) {
    return next(new Error('Django auth plugin requires JWT secret to be configured'));
  }

  // Set up SSO login route
  app.once('serverStarted', function (server) {
    // SSO token login endpoint
    app.router.get('/sso-login', function(req, res, next) {
      self.handleSSOLogin(req, res, next);
    });

    // Optional: Django credential verification endpoint
    app.router.post('/api/django-login', function(req, res, next) {
      self.handleCredentialLogin(req, res, next);
    });
  });

  return next(null);
};

DjangoAuth.prototype.handleSSOLogin = function(req, res, next) {
  var self = this;
  var token = req.query.token;

  if (!token) {
    return res.redirect('/login?error=missing_token');
  }

  try {
    // Verify JWT token
    var payload = jwt.verify(token, this.config.jwtSecret);
    
    // Find or create user
    self.findOrCreateUser(payload, function(err, user) {
      if (err) {
        logger.log('error', 'SSO login error:', err);
        return res.redirect('/login?error=sso_failed');
      }

      // Log the user in
      req.logIn(user, function(loginErr) {
        if (loginErr) {
          logger.log('error', 'Login error:', loginErr);
          return res.redirect('/login?error=login_failed');
        }

        // Log access
        usermanager.logAccess(user, function(logErr) {
          if (logErr) {
            logger.log('warn', 'Failed to log access:', logErr);
          }
          
          // Redirect to main application
          res.redirect('/dashboard');
        });
      });
    });

  } catch (jwtErr) {
    logger.log('error', 'JWT verification failed:', jwtErr);
    return res.redirect('/login?error=invalid_token');
  }
};

DjangoAuth.prototype.handleCredentialLogin = function(req, res, next) {
  var self = this;
  var email = req.body.email;
  var password = req.body.password;

  if (!email || !password) {
    return res.status(400).json({ error: 'Email and password required' });
  }

  // Verify credentials with Django
  self.verifyDjangoCredentials(email, password, function(err, djangoUser) {
    if (err || !djangoUser) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    // Find or create Adapt user
    self.findOrCreateUser(djangoUser, function(userErr, adaptUser) {
      if (userErr) {
        logger.log('error', 'User creation error:', userErr);
        return res.status(500).json({ error: 'User creation failed' });
      }

      // Log the user in
      req.logIn(adaptUser, function(loginErr) {
        if (loginErr) {
          return res.status(500).json({ error: 'Login failed' });
        }

        usermanager.logAccess(adaptUser, function() {
          res.status(200).json({
            id: adaptUser._id,
            email: adaptUser.email,
            tenantId: adaptUser._tenantId
          });
        });
      });
    });
  });
};

DjangoAuth.prototype.verifyDjangoCredentials = function(email, password, callback) {
  var options = {
    method: 'POST',
    url: this.config.djangoApiUrl + '/auth/verify',
    data: { email: email, password: password },
    timeout: 5000
  };

  axios(options)
    .then(function(response) {
      if (response.status === 200 && response.data.valid) {
        callback(null, response.data.user);
      } else {
        callback(new Error('Invalid credentials'));
      }
    })
    .catch(function(error) {
      logger.log('error', 'Django API error:', error.message);
      callback(error);
    });
};

DjangoAuth.prototype.findOrCreateUser = function(djangoUser, callback) {
  var self = this;
  
  // Try to find existing user
  usermanager.retrieveUser({ email: djangoUser.email, auth: PLUGIN_NAME }, function(err, existingUser) {
    if (err) {
      return callback(err);
    }

    if (existingUser) {
      // Update existing user
      var updateData = {
        firstName: djangoUser.first_name,
        lastName: djangoUser.last_name,
        lastAccess: new Date()
      };

      usermanager.updateUser({ _id: existingUser._id }, updateData, function(updateErr) {
        if (updateErr) {
          logger.log('warn', 'Failed to update user:', updateErr);
        }
        callback(null, existingUser);
      });
    } else if (self.config.createMissingUsers) {
      // Create new user
      var newUser = {
        email: djangoUser.email,
        firstName: djangoUser.first_name || '',
        lastName: djangoUser.last_name || '',
        auth: PLUGIN_NAME,
        firstAccess: new Date(),
        _isDeleted: false
      };

      usermanager.createUser(newUser, callback);
    } else {
      callback(new Error('User does not exist and auto-creation is disabled'));
    }
  });
};

// Required abstract methods
DjangoAuth.prototype.authenticate = function (req, res, next) {
  // This would be called for traditional form-based login
  // Redirect to Django login or handle credential verification
  return res.status(400).json({ error: 'Use SSO login or credential verification endpoint' });
};

DjangoAuth.prototype.disavow = function (req, res, next) {
  req.logout(() => res.status(200).end());
};

DjangoAuth.prototype.internalRegisterUser = function(retypePasswordRequired, user, cb) {
  return cb(new Error('User registration is handled by Django'));
};

DjangoAuth.prototype.resetPassword = function (req, res, next) {
  return res.status(400).json({ error: 'Password reset is handled by Django' });
};

DjangoAuth.prototype.internalResetPassword = function (user, next) {
  return next(new Error('Password reset is handled by Django'));
};

DjangoAuth.prototype.generateResetToken = function (req, res, next) {
  return res.status(400).json({ error: 'Password reset is handled by Django' });
};

DjangoAuth.prototype.internalGenerateResetToken = function (user, cb) {
  return cb(new Error('Password reset is handled by Django'));
};

// Export the plugin
module.exports = DjangoAuth;
```

### 3. Configuration

#### Adapt Configuration (conf/config.json)
```json
{
  "auth": "django",
  "auth_django_api_url": "https://your-django-domain.com/api",
  "auth_django_jwt_secret": "your-shared-secret-key",
  "auth_django_token_expiry": 15,
  "auth_django_create_users": true,
  "auth_django_default_roles": ["CourseCreator"]
}
```

### 4. Django API Endpoints

```python
# Django API views for credential verification
from rest_framework.decorators import api_view
from rest_framework.response import Response
from django.contrib.auth import authenticate
from django.contrib.auth.models import User

@api_view(['POST'])
def verify_credentials(request):
    email = request.data.get('email')
    password = request.data.get('password')
    
    if not email or not password:
        return Response({'valid': False, 'error': 'Missing credentials'}, status=400)
    
    # Try to authenticate
    user = authenticate(request, username=email, password=password)
    
    if user and user.is_active and user.is_staff:
        return Response({
            'valid': True,
            'user': {
                'email': user.email,
                'first_name': user.first_name,
                'last_name': user.last_name,
                'is_staff': user.is_staff
            }
        })
    
    return Response({'valid': False, 'error': 'Invalid credentials'}, status=401)

# URL configuration
from django.urls import path

urlpatterns = [
    path('api/auth/verify', verify_credentials, name='verify_credentials'),
]
```

## Strategy B: Alternative Credential Proxy Implementation

If you prefer a simpler approach that works within the existing login form, you can modify the Django plugin to use a Passport.js strategy:

```javascript
// In the Django plugin init method, add:
var Strategy = require('passport-strategy');

function DjangoStrategy(options, verify) {
  Strategy.call(this);
  this.name = 'django';
  this._verify = verify;
  this._options = options;
}

util.inherits(DjangoStrategy, Strategy);

DjangoStrategy.prototype.authenticate = function(req) {
  var self = this;
  var email = req.body.email;
  var password = req.body.password;
  
  // Verify with Django API
  self._options.verifyFunction(email, password, function(err, user) {
    if (err) return self.error(err);
    if (!user) return self.fail();
    self.success(user);
  });
};

// Register the strategy
passport.use(new DjangoStrategy({
  verifyFunction: self.verifyDjangoCredentials.bind(self)
}, function(user, done) {
  done(null, user);
}));
```

## Security Considerations

1. **JWT Secret**: Use a strong, randomly generated shared secret
2. **Token Expiry**: Keep SSO tokens short-lived (15 minutes max)
3. **HTTPS Only**: Ensure all communication uses HTTPS
4. **IP Validation**: Consider adding IP-based validation
5. **User Permissions**: Map Django user roles to Adapt permissions appropriately

## Testing

1. Create Django admin link with SSO token
2. Test auto-login flow
3. Test user creation/update process
4. Verify session management
5. Test error scenarios (expired tokens, invalid users, etc.)

This implementation provides both seamless SSO and fallback credential verification while following Adapt's plugin architecture patterns.