import jwt from "jsonwebtoken";

const generateToken = (id, authVersion = 0) => {
    return jwt.sign({ id, ver: Number(authVersion || 0) }, process.env.JWT_SECRET, {
        expiresIn: "30d",
    });
};

export default generateToken;
