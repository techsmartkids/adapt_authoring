# Django SSO Authentication Plugin

This plugin enables Single Sign-On (SSO) integration between Django and the Adapt Authoring Tool.

## Features

- **Direct SSO**: Users can click a link in Django admin to automatically log into Adapt
- **Credential Verification**: Alternative login method that verifies Django credentials
- **Auto User Creation**: Automatically creates Adapt users from Django user data
- **User Synchronization**: Updates user information from Django on each login

## Installation

1. Copy this plugin to `plugins/auth/django/`
2. Install dependencies:
   ```bash
   npm install
   ```
3. Configure your Adapt instance (see Configuration section)
4. Restart the Adapt Authoring Tool

## Configuration

Add the following to your `conf/config.json`:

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

### Configuration Options

- `auth_django_api_url`: Base URL of your Django API
- `auth_django_jwt_secret`: Shared secret for JWT token verification (must match Django)
- `auth_django_token_expiry`: Token expiry time in minutes (default: 15)
- `auth_django_create_users`: Whether to auto-create missing users (default: true)
- `auth_django_default_roles`: Default roles for new users (default: ["CourseCreator"])

## Django Setup

### 1. Install JWT Library

```bash
pip install PyJWT
```

### 2. Add to Django Settings

```python
# settings.py
ADAPT_SSO_SECRET = 'your-shared-secret-key'  # Must match Adapt configuration
ADAPT_SSO_URL = 'https://your-adapt-domain.com'
```

### 3. Create Token Generation Function

```python
# utils.py or admin.py
import jwt
from datetime import datetime, timedelta
from django.conf import settings

def generate_adapt_sso_token(user):
    payload = {
        'email': user.email,
        'first_name': user.first_name,
        'last_name': user.last_name,
        'is_staff': user.is_staff,
        'exp': datetime.utcnow() + timedelta(minutes=15),
        'iat': datetime.utcnow(),
        'iss': 'django-platform'
    }
    return jwt.encode(payload, settings.ADAPT_SSO_SECRET, algorithm='HS256')

def get_adapt_sso_url(user):
    token = generate_adapt_sso_token(user)
    return f"{settings.ADAPT_SSO_URL}/sso-login?token={token}"
```

### 4. Add Admin Interface Links

```python
# admin.py
from django.contrib import admin
from django.utils.html import format_html
from django.contrib.auth.models import User

class CustomUserAdmin(admin.ModelAdmin):
    def adapt_login_link(self, obj):
        if obj.is_staff:
            url = get_adapt_sso_url(obj)
            return format_html(
                '<a href="{}" target="_blank" class="button">Login to Adapt</a>', 
                url
            )
        return "Not authorized"
    
    adapt_login_link.short_description = "Adapt Authoring"
    list_display = ['username', 'email', 'first_name', 'last_name', 'adapt_login_link']

# Re-register User admin
admin.site.unregister(User)
admin.site.register(User, CustomUserAdmin)
```

### 5. Optional: API Endpoint for Credential Verification

```python
# views.py
from rest_framework.decorators import api_view
from rest_framework.response import Response
from django.contrib.auth import authenticate

@api_view(['POST'])
def verify_credentials(request):
    email = request.data.get('email')
    password = request.data.get('password')
    
    if not email or not password:
        return Response({'valid': False, 'error': 'Missing credentials'}, status=400)
    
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

# urls.py
from django.urls import path
urlpatterns = [
    path('api/auth/verify', verify_credentials, name='verify_credentials'),
]
```

## Usage

### Direct SSO Flow
1. User logs into Django admin
2. Clicks "Login to Adapt" link next to their user record
3. Automatically logged into Adapt (user created if needed)

### Alternative Login Flow
1. User visits Adapt login page
2. Enters Django username/password
3. Adapt verifies with Django API
4. User logged in (user created if needed)

## Security Considerations

- Use HTTPS for all communications
- Keep JWT tokens short-lived (15 minutes recommended)
- Use strong, random shared secrets
- Consider IP address validation for additional security
- Regularly rotate shared secrets

## Troubleshooting

### Common Issues

1. **"JWT secret required" error**
   - Ensure `auth_django_jwt_secret` is configured in config.json

2. **"Invalid token" errors**
   - Check that JWT secret matches between Django and Adapt
   - Verify token hasn't expired
   - Check system clocks are synchronized

3. **User creation failures**
   - Check that `auth_django_create_users` is set to true
   - Verify user has required fields (email)
   - Check database permissions

4. **Django API connection errors**
   - Verify `auth_django_api_url` is correct and accessible
   - Check Django API is running and responding
   - Verify network connectivity between services

### Logs

Check Adapt logs for detailed error messages:
- SSO token validation errors
- User creation/update errors  
- Django API communication errors

## Development

To modify this plugin:

1. Edit `index.js` for core functionality
2. Update `defaults.json` for configuration options
3. Restart Adapt to reload changes
4. Check logs for any errors

## License

This plugin follows the same license as the Adapt Authoring Tool.