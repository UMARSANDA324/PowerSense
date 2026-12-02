import mongoose from "mongoose";
import Feeder from "../models/Location/Feeder.js";

/**
 * Check if an admin has access to a specific feeder
 * @param {Object} user - The authenticated user object
 * @param {String} feederIdentifier - The name or ID of the feeder
 * @returns {Promise<boolean>} - True if user has access, false otherwise
 */
export const hasFeederAccess = async (user, feederIdentifier) => {
  if (!user) return false;

  // Platform owner has global access to all feeders
  if (user.role === "platform-owner") {
    return true;
  }

  const isObjectId = mongoose.Types.ObjectId.isValid(feederIdentifier);
  const query = isObjectId 
    ? { _id: feederIdentifier } 
    : { name: feederIdentifier };

  // Super admin has access to all feeders in their company
  if (user.role === "super-admin" || user.role === "company-super-admin") {
    if (user.companyId) {
      const feeder = await Feeder.findOne({
        ...query,
        companyId: user.companyId
      });
      return !!feeder;
    }
    // If no companyId specified on super admin, check if feeder exists
    const feeder = await Feeder.findOne(query);
    return !!feeder;
  }

  // Regular admin / regional admin must have this feeder in their assignedFeeders
  if (user.role === "admin" || user.role === "regional-admin") {
    if (!user.assignedFeeders || user.assignedFeeders.length === 0) {
      return false;
    }

    // assignedFeeders may contain ObjectIds or strings
    const assignedIds = user.assignedFeeders.map(f => (f?._id || f).toString());

    const feeder = await Feeder.findOne(query);
    if (!feeder) return false;

    // Check if the feeder's ID is in the assigned list
    const isAssigned = assignedIds.includes(feeder._id.toString());
    if (!isAssigned) return false;

    // If admin has a companyId, verify feeder belongs to same company
    if (user.companyId && feeder.companyId) {
      if (user.companyId.toString() !== feeder.companyId.toString()) {
        return false;
      }
    }

    return true;
  }

  // Regular users and others don't have admin control access
  return false;
};

/**
 * Get all feeder names that a user has access to
 * @param {Object} user - The authenticated user object
 * @returns {Promise<Array>} - Array of feeder names
 */
export const getAccessibleFeeders = async (user) => {
  // Platform owner has access to all feeders
  if (user.role === "platform-owner" || user.role === "super-admin") {
    // CRITICAL: Apply tenant filtering even for super-admin to prevent cross-tenant data leakage
    // Platform owners can see all feeders, but company-super-admins should only see their company's feeders
    if (user.role === "platform-owner") {
      const allFeeders = await Feeder.find();
      return allFeeders.map(f => f.name);
    } else if (user.companyId) {
      const companyFeeders = await Feeder.find({ companyId: user.companyId });
      return companyFeeders.map(f => f.name);
    } else {
      return [];
    }
  }

  // Regular admin gets only their assigned feeders
  if (user.role === "admin") {
    if (!user.assignedFeeders || user.assignedFeeders.length === 0) {
      return [];
    }

    const feeders = await Feeder.find({
      _id: { $in: user.assignedFeeders }
    });

    return feeders.map(f => f.name);
  }

  // Regular users don't have admin access
  return [];
};

/**
 * Build a MongoDB query filter for feeder-based access control
 * @param {Object} user - The authenticated user object
 * @param {string} [fieldName] - The field name to filter on (default: "feeder")
 * @returns {Promise<Object>} - MongoDB query object
 */
export const getFeederQuery = async (user, fieldName = "feeder") => {
  // Platform owner: no filter (global access)
  if (user.role === "platform-owner") {
    return {};
  }

  // Super admin: filter by company to prevent cross-tenant data leakage
  if (user.role === "super-admin") {
    if (user.companyId) {
      return { companyId: user.companyId };
    }
    return { _id: null }; // No company ID, no access
  }

  // Regular admin: filter by assigned feeders
  if (user.role === "admin") {
    if (!user.assignedFeeders || user.assignedFeeders.length === 0) {
      return { _id: null };
    }
    
    // Get feeder IDs (since assignedFeeders are ObjectIds)
    const feederIds = user.assignedFeeders;
    const feeders = await Feeder.find({ _id: { $in: feederIds } }).select('name _id');
    const feederNames = feeders.map(f => f.name);
    
    // Build query based on field name type
    if (fieldName === "feeder") {
      // For reports: filter by feeder name
      return { [fieldName]: { $in: feederNames } };
    } else if (fieldName === "assignedFeeders") {
      // For users: filter by assigned feeders (ObjectIds)
      return { [fieldName]: { $in: feederIds } };
    }
    // Default: try both name and ID
    return { $or: [
      { [fieldName]: { $in: feederNames } },
      { [fieldName]: { $in: feederIds } }
    ]};
  }

  // Regular users: no records
  return { _id: null };
};
