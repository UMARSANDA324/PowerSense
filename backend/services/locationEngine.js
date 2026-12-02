import LGA from "../models/Location/LGA.js";
import Ward from "../models/Location/Ward.js";
import Feeder from "../models/Location/Feeder.js";
import State from "../models/Location/State.js";

const escapeRegex = (value) => {
    return String(value || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
};

/**
 * Location Utility Service
 * Provides methods to work with the hierarchical location structure:
 * State → LGA → Ward → Feeder
 */
export class LocationEngine {
    /**
     * Get location hierarchy by LGA name
     * @param {string} lgaName - Name of the LGA
     * @param {string} stateName - Name of the state (optional)
     * @returns {object} Location hierarchy
     */
    static async getLocationByLGA(lgaName, stateName = null) {
        try {
            let lga;
            let state;
            if (stateName) {
                state = await State.findOne({ name: stateName });
                if (state) {
                    lga = await LGA.findOne({ name: lgaName, state: state._id });
                }
            }
            if (!lga) {
                // Search across all states
                lga = await LGA.findOne({ name: lgaName }).populate('state');
                if (lga && lga.state) {
                    state = lga.state;
                }
            }
            if (!lga) throw new Error(`LGA '${lgaName}' not found`);
            if (!state) throw new Error(`State for LGA '${lgaName}' not found`);

            const wards = await Ward.find({ lga: lga._id, isActive: { $ne: false } });
            
            const feeders = await Feeder.find({
                wards: { $in: wards.map(w => w._id) },
                isActive: { $ne: false }
            }).populate('wards');

            return {
                state: { id: state._id, name: state.name },
                lga: { id: lga._id, name: lga.name },
                wards: wards.map(w => ({ id: w._id, name: w.name })),
                feeders: feeders.map(f => ({ id: f._id, name: f.name }))
            };
        } catch (error) {
            throw new Error(`Error getting location by LGA: ${error.message}`);
        }
    }

    /**
     * Get location hierarchy by Ward name
     * @param {string} wardNameOrSlug - Name or slug of the ward
     * @returns {object} Location hierarchy
     */
    static async getLocationByWard(wardNameOrSlug) {
        try {
            const regex = new RegExp(`^${escapeRegex(wardNameOrSlug)}$`, 'i');
            const ward = await Ward.findOne({
                $or: [
                    { name: regex },
                    { slug: regex },
                    { areaId: regex },
                    { wardName: regex },
                    { aliases: { $elemMatch: regex } }
                ]
            }).populate({
                path: 'lga',
                populate: { path: 'state' }
            });

            if (!ward) throw new Error(`Ward '${wardNameOrSlug}' not found`);

            const feeders = await Feeder.find({
                wards: ward._id,
                isActive: { $ne: false }
            }).populate('wards');

            return {
                state: { id: ward.lga.state._id, name: ward.lga.state.name },
                lga: { id: ward.lga._id, name: ward.lga.name },
                ward: {
                    id: ward._id,
                    name: ward.name,
                    slug: ward.slug,
                    wardName: ward.wardName
                },
                feeders: feeders.map(f => ({ id: f._id, name: f.name }))
            };
        } catch (error) {
            throw new Error(`Error getting location by Ward: ${error.message}`);
        }
    }

    /**
     * Resolve ambiguous location reference
     * Tries to match against LGA, Ward, or Feeder
     * @param {string} locationName - Location name to resolve
     * @param {string} stateName - State context (optional)
     * @returns {object} Resolved location details
     */
    static async resolveLocation(locationName, stateName = null) {
        try {
            const escaped = escapeRegex(locationName);
            const regex = new RegExp(`^${escaped}$`, 'i');

            // 1. Try to find as LGA
            let lgaQuery = { name: regex };
            if (stateName) {
                const state = await State.findOne({ name: stateName });
                if (state) {
                    lgaQuery.state = state._id;
                }
            }
            let lga = await LGA.findOne(lgaQuery);
            if (lga) {
                const state = await State.findById(lga.state);
                return {
                    type: "lga",
                    location: await this.getLocationByLGA(lga.name, state ? state.name : null)
                };
            }

            // 2. Try to find as Ward by name, slug, wardName, or alias
            let wardQuery = {
                $or: [
                    { name: regex },
                    { slug: regex },
                    { areaId: regex },
                    { wardName: regex },
                    { aliases: { $elemMatch: regex } }
                ]
            };
            if (stateName) {
                const state = await State.findOne({ name: stateName });
                if (state) {
                    wardQuery.state = state._id;
                }
            }
            let ward = await Ward.findOne(wardQuery);
            if (ward) {
                return {
                    type: "ward",
                    location: await this.getLocationByWard(ward.name)
                };
            }

            // 3. Try to find as Feeder
            let feeder = await Feeder.findOne({
                name: regex
            });
            if (feeder) {
                // Find primary ward for the feeder to resolve its state/LGA
                const populatedFeeder = await Feeder.findById(feeder._id).populate({
                    path: 'wards',
                    populate: {
                        path: 'lga',
                        populate: { path: 'state' }
                    }
                });
                
                const primaryWard = populatedFeeder?.wards?.[0];
                return {
                    type: "feeder",
                    location: {
                        state: primaryWard?.lga?.state ? { id: primaryWard.lga.state._id, name: primaryWard.lga.state.name } : null,
                        lga: primaryWard?.lga ? { id: primaryWard.lga._id, name: primaryWard.lga.name } : null,
                        wards: populatedFeeder?.wards?.map(w => ({ id: w._id, name: w.name })) || [],
                        feeder: { id: feeder._id, name: feeder.name }
                    }
                };
            }

            return null; // Not found
        } catch (error) {
            throw new Error(`Error resolving location: ${error.message}`);
        }
    }

    /**
     * Validate if a location path is complete and correct
     * @param {string} state - State name
     * @param {string} lga - LGA name
     * @param {string} ward - Ward name (optional)
     * @returns {object} Validation result
     */
    static async validateLocation(state, lga, ward = null) {
        try {
            const result = {
                isValid: false,
                errors: [],
                hierarchy: {}
            };

            // Validate state
            const stateDoc = await State.findOne({ name: state });
            if (!stateDoc) {
                result.errors.push(`State '${state}' not found`);
                return result;
            }
            result.hierarchy.state = { id: stateDoc._id, name: stateDoc.name };

            // Validate LGA
            const lgaDoc = await LGA.findOne({ name: lga, state: stateDoc._id });
            if (!lgaDoc) {
                result.errors.push(`LGA '${lga}' not found in ${state}`);
                return result;
            }
            result.hierarchy.lga = { id: lgaDoc._id, name: lgaDoc.name };

            // Validate Ward if provided
            if (ward) {
                const wardDoc = await Ward.findOne({ name: ward, lga: lgaDoc._id });
                if (!wardDoc) {
                    result.errors.push(`Ward '${ward}' not found in ${lga}`);
                    return result;
                }
                result.hierarchy.ward = { id: wardDoc._id, name: wardDoc.name };
            }

            result.isValid = true;
            return result;
        } catch (error) {
            return {
                isValid: false,
                errors: [`Validation error: ${error.message}`],
                hierarchy: {}
            };
        }
    }

    /**
     * Find all LGAs in a state
     * @param {string} stateName - Name of the state (optional)
     * @returns {array} Array of LGAs
     */
    static async getLGAsByState(stateName = null) {
        try {
            let query = { isActive: { $ne: false } };
            if (stateName) {
                const state = await State.findOne({ name: stateName });
                if (!state) throw new Error(`State '${stateName}' not found`);
                query.state = state._id;
            }

            const lgas = await LGA.find(query).sort({ name: 1 });
            return lgas.map(l => ({ id: l._id, name: l.name }));
        } catch (error) {
            throw new Error(`Error getting LGAs: ${error.message}`);
        }
    }

    /**
     * Find all wards in an LGA
     * @param {string} lgaName - Name of the LGA
     * @param {string} stateName - Name of the state (optional)
     * @returns {array} Array of wards
     */
    static async getWardsByLGA(lgaName, stateName = null) {
        try {
            let lgaQuery = { name: lgaName };
            if (stateName) {
                const state = await State.findOne({ name: stateName });
                if (state) {
                    lgaQuery.state = state._id;
                }
            }
            const lga = await LGA.findOne(lgaQuery);
            if (!lga) throw new Error(`LGA '${lgaName}' not found`);

            const wards = await Ward.find({
                lga: lga._id,
                isActive: { $ne: false }
            }).sort({ name: 1 });

            return wards.map(w => ({ id: w._id, name: w.name }));
        } catch (error) {
            throw new Error(`Error getting wards: ${error.message}`);
        }
    }

    /**
     * Find all feeders serving specific wards
     * @param {array} wardIds - Array of ward IDs
     * @returns {array} Array of feeders
     */
    static async getFeedersByWards(wardIds = []) {
        try {
            const feeders = await Feeder.find({
                wards: { $in: wardIds },
                isActive: { $ne: false }
            }).sort({ name: 1 });

            return feeders.map(f => ({ id: f._id, name: f.name }));
        } catch (error) {
            throw new Error(`Error getting feeders: ${error.message}`);
        }
    }
}

export default LocationEngine;
