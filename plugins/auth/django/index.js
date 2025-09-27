// LICENCE https://github.com/adaptlearning/adapt_authoring/blob/master/LICENSE
/**
 * Django SSO authentication plugin for Adapt Authoring Tool
 * 
 * Supports two authentication modes:
 * 1. Direct SSO via JWT tokens from Django admin
 * 2. Credential verification proxy (optional)
 */

var auth = require('../../../lib/auth');
var configuration = require('../../../lib/configuration');
var usermanager = require('../../../lib/usermanager');
var util = require('util');
var jwt = require('jsonwebtoken');
var axios = require('axios');
var passport = require('passport');
var logger = require('../../../lib/logger');
var permissions = require('../../../lib/permissions');

var PLUGIN_NAME = 'django';

var MESSAGES = {
  INVALID_TOKEN: 'Invalid or expired SSO token',
  MISSING_TOKEN: 'SSO token is required',
  USER_CREATION_FAILED: 'Failed to create user account',
  DJANGO_API_ERROR: 'Unable to verify credentials with Django service'
};

var ERROR_CODES = {
  INVALID_TOKEN: 1,
  MISSING_TOKEN: 2,
  USER_CREATION_FAILED: 3,
  DJANGO_API_ERROR: 4
};

function DjangoAuth() {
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
    logger.log('error', 'Django auth plugin requires JWT secret to be configured');
    return next(new Error('Django auth plugin requires JWT secret to be configured'));
  }

  logger.log('info', 'Django auth plugin initialized with API URL:', this.config.djangoApiUrl);

  // Set up routes after server starts
  app.once('serverStarted', function (server) {
    // SSO token login endpoint
    server.get('/sso-login', function(req, res, next) {
      self.handleSSOLogin(req, res, next);
    });

    // Optional: Django credential verification endpoint
    server.post('/api/django-login', function(req, res, next) {
      self.handleCredentialLogin(req, res, next);
    });

    logger.log('info', 'Django SSO routes registered: /sso-login, /api/django-login');
  });

  return next(null);
};

/**
 * Handle SSO login with JWT token from Django
 */
DjangoAuth.prototype.handleSSOLogin = function(req, res, next) {
  var self = this;
  var token = req.query.token;

  if (!token) {
    logger.log('warn', 'SSO login attempted without token');
    return res.redirect('/login?error=missing_token');
  }

  try {
    // Verify JWT token
    var payload = jwt.verify(token, this.config.jwtSecret);
    
    logger.log('info', 'Valid SSO token for user:', payload.email);
    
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
          
          logger.log('info', 'SSO login successful for user:', user.email);
          // Redirect to main application
          res.redirect('/dashboard');
        });
      });
    });

  } catch (jwtErr) {
    logger.log('error', 'JWT verification failed:', jwtErr.message);
    return res.redirect('/login?error=invalid_token');
  }
};

/**
 * Handle credential-based login (optional alternative)
 */
DjangoAuth.prototype.handleCredentialLogin = function(req, res, next) {
  var self = this;
  var email = req.body.email;
  var password = req.body.password;

  if (!email || !password) {
    return res.status(400).json({ 
      error: 'Email and password required',
      errorCode: ERROR_CODES.MISSING_TOKEN
    });
  }

  // Verify credentials with Django
  self.verifyDjangoCredentials(email, password, function(err, djangoUser) {
    if (err || !djangoUser) {
      logger.log('warn', 'Django credential verification failed for:', email);
      return res.status(401).json({ 
        error: 'Invalid credentials',
        errorCode: ERROR_CODES.INVALID_TOKEN
      });
    }

    // Find or create Adapt user
    self.findOrCreateUser(djangoUser, function(userErr, adaptUser) {
      if (userErr) {
        logger.log('error', 'User creation error:', userErr);
        return res.status(500).json({ 
          error: 'User creation failed',
          errorCode: ERROR_CODES.USER_CREATION_FAILED
        });
      }

      // Log the user in
      req.logIn(adaptUser, function(loginErr) {
        if (loginErr) {
          return res.status(500).json({ error: 'Login failed' });
        }

        usermanager.logAccess(adaptUser, function() {
          // Get user permissions
          permissions.getUserPermissions(adaptUser._id, function(permErr, userPermissions) {
            if (permErr) {
              logger.log('warn', 'Failed to get user permissions:', permErr);
              userPermissions = [];
            }

            logger.log('info', 'Django credential login successful for:', adaptUser.email);
            res.status(200).json({
              id: adaptUser._id,
              email: adaptUser.email,
              tenantId: adaptUser._tenantId,
              permissions: userPermissions
            });
          });
        });
      });
    });
  });
};

/**
 * Verify credentials with Django API
 */
DjangoAuth.prototype.verifyDjangoCredentials = function(email, password, callback) {
  var options = {
    method: 'POST',
    url: this.config.djangoApiUrl + '/auth/verify',
    data: { email: email, password: password },
    timeout: 5000,
    headers: {
      'Content-Type': 'application/json'
    }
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

/**
 * Find existing user or create new one from Django user data
 */
DjangoAuth.prototype.findOrCreateUser = function(djangoUser, callback) {
  var self = this;
  
  // Try to find existing user
  usermanager.retrieveUser({ email: djangoUser.email, auth: PLUGIN_NAME }, function(err, existingUser) {
    if (err) {
      return callback(err);
    }

    if (existingUser) {
      // Update existing user with latest info from Django
      var updateData = {
        firstName: djangoUser.first_name || existingUser.firstName,
        lastName: djangoUser.last_name || existingUser.lastName,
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

      logger.log('info', 'Creating new user from Django SSO:', newUser.email);
      usermanager.createUser(newUser, callback);
    } else {
      callback(new Error('User does not exist and auto-creation is disabled'));
    }
  });
};

/**
 * Get login HTML for alternative authentication methods
 */
DjangoAuth.prototype.getLoginHtml = function() {
  return '<a href="/sso-login" class="django-sso-link">Login with Django Account</a>';
};

// Required abstract method implementations

DjangoAuth.prototype.authenticate = function (req, res, next) {
  // For form-based login, redirect to credential verification
  return this.handleCredentialLogin(req, res, next);
};

DjangoAuth.prototype.disavow = function (req, res, next) {
  req.logout(function(err) {
    if (err) {
      logger.log('error', 'Logout error:', err);
      return res.status(500).end();
    }
    res.status(200).end();
  });
};

DjangoAuth.prototype.internalRegisterUser = function(retypePasswordRequired, user, cb) {
  return cb(new Error('User registration is handled by Django platform'));
};

DjangoAuth.prototype.resetPassword = function (req, res, next) {
  return res.status(400).json({ 
    error: 'Password reset is handled by Django platform'
  });
};

DjangoAuth.prototype.internalResetPassword = function (user, next) {
  return next(new Error('Password reset is handled by Django platform'));
};

DjangoAuth.prototype.generateResetToken = function (req, res, next) {
  return res.status(400).json({ 
    error: 'Password reset is handled by Django platform'
  });
};

DjangoAuth.prototype.internalGenerateResetToken = function (user, cb) {
  return cb(new Error('Password reset is handled by Django platform'));
};

// Export the plugin
module.exports = DjangoAuth;