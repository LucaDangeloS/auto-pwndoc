var mongoose = require('mongoose')
var Schema = mongoose.Schema

var ImageSchema = new Schema({
    auditId:    {type: Schema.Types.ObjectId, ref: 'Audit'},
    value:      {type: String, required: true, unique: true},
    name:       String

}, {timestamps: true})

/*
*** Statics ***
*/

// Get one image
ImageSchema.statics.getOne = (imageId) => {
    return new Promise((resolve, reject) => {
        var query = Image.findById(imageId)
        
        query.select('auditId value name')
        query.exec()
        .then((row) => {
            if (row)
                resolve(row)
            else 
                throw({fn: 'NotFound', message: 'Image not found'});
        })
        .catch((err) => {
            reject(err)
        })
    })
}

// Create image
ImageSchema.statics.create = (image) => {
    const now = new Date();
    return Image.findOneAndUpdate(
        {value: image.value},
        {$setOnInsert: {...image, createdAt: now, updatedAt: now}},
        {upsert: true, new: true, runValidators: true, timestamps: false, projection: {_id: 1}}
    ).exec()
    .catch(err => {
        if (err.code === 11000) return Image.findOne({value: image.value}).select('_id').orFail().exec();
        throw err;
    })
    .then(row => ({_id: row._id}));
}

// Delete image
ImageSchema.statics.delete = (imageId) => {
    return new Promise((resolve, reject) => {
        var query = Image.findByIdAndDelete(imageId)
        query.exec()
        .then((rows) => {
            if (rows)
                resolve(rows)
            else
                reject({fn: 'NotFound', message: 'Image not found'})
        })
        .catch((err) => {
            reject(err)
        })
    })
}

/*
*** Methods ***
*/

var Image = mongoose.model('Image', ImageSchema)
Image.syncIndexes()
module.exports = Image
