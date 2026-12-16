const ROLES = require('../config/roles');

function authorizeRoles(...allowedRoles) {
  if (allowedRoles.length === 0 || allowedRoles.some((role) => !ROLES.includes(role))) {
    throw new Error('authorizeRoles requires one or more valid user roles.');
  }

  return (req, res, next) => {
    if (!req.auth) {
      return res.status(401).json({
        error: { message: 'Authentication is required.' },
      });
    }

    if (!allowedRoles.includes(req.auth.role)) {
      return res.status(403).json({
        error: { message: 'You do not have permission to perform this action.' },
      });
    }

    return next();
  };
}

module.exports = { authorizeRoles };
